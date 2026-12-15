#!/usr/bin/env node
// The rolling-swap demo: continuous streaming decode + active tool-call traffic hits the router
// while a canary GPU detaches, stages a new pack, and promotes it — zero downtime, watchable
// live in the router's own dashboard (decode tok/s chart + MoE honeycomb). `--mock` (the
// default) runs an in-process fake Basalt; `--live --pack PATH` drives a real router.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

// ── the bundled pool client ────────────────────────────────────────────────────────────────────
// `.test-build/pool.mjs` is built by `npm run test:build`; `npm run demo:pool` builds first.
const BUNDLE = new URL("../.test-build/pool.mjs", import.meta.url);
let poolClient;
try {
	poolClient = await import(BUNDLE);
} catch {
	console.error(
		"demo:pool could not load the test bundle (.test-build/pool.mjs).\n" +
		"Run `npm run test:build` first, or use `npm run demo:pool` (which builds the bundle first).",
	);
	process.exit(1);
}
const { getPool, resolvePoolApiKey, rollingSwap } = poolClient;

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const opts = {
	live: false,
	mock: false,
	router: "http://127.0.0.1:18014",
	apiKey: undefined,
	apiKeyFile: undefined,
	model: "qwen4-35b-a3b",
	pack: undefined,
	canaryGpu: undefined,
	concurrency: 8,
	maxTokens: 768,
	warmupS: 8,
	holdS: 6,
	settleS: 8,
	timeoutS: 120,
	rollBack: false,
};
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	const next = () => {
		if (i + 1 >= args.length) {
			console.error(`demo: ${a} needs a value`);
			process.exit(2);
		}
		return args[++i];
	};
	switch (a) {
		case "--live": opts.live = true; break;
		case "--mock": opts.mock = true; break;
		case "--router": opts.router = next(); break;
		case "--api-key": opts.apiKey = next(); break;
		case "--api-key-file": opts.apiKeyFile = next(); break;
		case "--model": opts.model = next(); break;
		case "--pack": opts.pack = next(); break;
		case "--canary-gpu": opts.canaryGpu = Number(next()); break;
		case "--concurrency": opts.concurrency = Number(next()); break;
		case "--max-tokens": opts.maxTokens = Number(next()); break;
		case "--warmup-s": opts.warmupS = Number(next()); break;
		case "--hold-s": opts.holdS = Number(next()); break;
		case "--settle-s": opts.settleS = Number(next()); break;
		case "--timeout-s": opts.timeoutS = Number(next()); break;
		case "--roll-back": opts.rollBack = true; break;
		default:
			console.error(`demo: unknown flag ${a}`);
			process.exit(2);
	}
}
if (opts.live && opts.mock) {
	console.error("demo: choose --live or --mock, not both");
	process.exit(2);
}
if (opts.live && !opts.pack) {
	console.error("demo: --live needs --pack PATH");
	process.exit(2);
}
if (!opts.live) opts.mock = true;
for (const k of ["concurrency", "maxTokens", "warmupS", "holdS", "settleS", "timeoutS"]) {
	if (!Number.isFinite(opts[k]) || opts[k] <= 0) {
		console.error(`demo: --${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)} must be a positive number`);
		process.exit(2);
	}
}

// ── shared state ───────────────────────────────────────────────────────────────────────────────
const stats = {
	activeSessions: 0,
	requestsOk: 0,
	toolCallsAttempted: 0,
	toolCallsOk: 0,
	toolCallsDropped: 0,
	errors: 0,
	totalTokens: 0,
	peakTokS: 0,
};
const tokSamples = []; // { t: epoch ms, n: completion tokens } — the rolling 2 s window
let shuttingDown = false;
const shutdownCtl = new AbortController();
let phase = "warmup";
let lastPoolLines = "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const stamp = () => new Date().toISOString().slice(11, 19);

/** The rolling 2-second aggregate decode rate, in tokens per second. */
function liveTokS() {
	const cutoff = Date.now() - 2000;
	while (tokSamples.length && tokSamples[0].t < cutoff) tokSamples.shift();
	const n = tokSamples.reduce((s, x) => s + x.n, 0);
	return n / 2;
}

function recordWindowTokens(n) {
	if (n <= 0) return;
	tokSamples.push({ t: Date.now(), n });
}

// ── the mock Basalt ────────────────────────────────────────────────────────────────────────────
// A 2-GPU x 4-slot pool, ~120–250 ms pool-op latency, and SSE streams that always finish cleanly
// so detach/roll never drop an active request.
const MOCK_PACK_OLD = "packs/alpha-v1.basalt";
const MOCK_PACK_NEW = "packs/alpha-v2.basalt";
const DENSE = [
	"the decoder warms the kv cache in tile-sized blocks, ",
	"each block pinned while the moe router scatters tokens across experts, ",
	"attention heads interleave with the gather so the memory bus stays saturated, ",
	"the scheduler admits the next batch the moment a slot frees, ",
	"speculative drafts verify in the same pass without stalling the stream, ",
	"quantized weights stream from host memory at line rate, ",
	"the honeycomb of expert tiles lights up as routing decisions land, ",
	"every token carries its logits forward into the next decode step, ",
	"batch decay is compensated by the admission controller, ",
	"the ring buffer of kv pages never rewinds mid-stream, ",
	"decode tok/s holds flat while the canary drains, ",
	"and the roll lands without a single dropped request. ",
];

async function startMockServer() {
	const poolState = {
		model: opts.model,
		generation: 1,
		pack: MOCK_PACK_OLD,
		replicas: [0, 1].map((gpu) => ({
			gpu, state: "active", in_flight: 0, loaded: true, asleep: false,
			pack: MOCK_PACK_OLD, generation: 1, slots: 4, error: null,
		})),
	};
	const json = (res, status, obj) => {
		res.writeHead(status, { "content-type": "application/json" });
		res.end(JSON.stringify(obj));
	};
	const readBody = (req) =>
		new Promise((resolve) => {
			let buf = "";
			req.on("data", (c) => (buf += c));
			req.on("end", () => {
				try { resolve(JSON.parse(buf)); } catch { resolve({}); }
			});
		});
	const tick = () => sleep(20 + rnd(0, 30));
	const lat = () => sleep(120 + Math.random() * 130);

	const chat = (res, body) => {
		res.writeHead(200, {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			connection: "keep-alive",
		});
		const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
		const maxTokens = body.max_tokens ?? opts.maxTokens;
		const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
		const text = (body.messages ?? [])
			.map((m) => (typeof m.content === "string" ? m.content : ""))
			.join(" ");
		const session = /session (\d+)/.exec(text)?.[1] ?? "0";
		const step = /step (\d+)/.exec(text)?.[1] ?? "0";
		(async () => {
			if (hasTools) {
				const args = JSON.stringify({
					session: Number(session),
					step: Number(step),
					summary: `checkpoint: session ${session} step ${step} decode + tool ok`,
				});
				const id = `call_${randomUUID().slice(0, 8)}`;
				const cut = Math.ceil(args.length / 3);
				for (const frag of [args.slice(0, cut), args.slice(cut, cut * 2), args.slice(cut * 2)]) {
					await tick();
					send({
						choices: [{
							delta: { tool_calls: [{ index: 0, id, type: "function", function: { name: "record_checkpoint", arguments: frag } }] },
						}],
					});
				}
				await tick();
				send({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
				send({ choices: [], usage: { prompt_tokens: rnd(64, 128), completion_tokens: rnd(40, 72) } });
			} else {
				const tokens = Math.max(64, Math.min(maxTokens, rnd(256, 352)));
				for (let i = 0; i < 12; i++) {
					await tick();
					send({ choices: [{ delta: { content: DENSE[i % DENSE.length] } }] });
				}
				send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
				send({ choices: [], usage: { prompt_tokens: rnd(64, 128), completion_tokens: tokens } });
			}
			res.end("data: [DONE]\n\n");
		})();
	};

	const server = createServer(async (req, res) => {
		const url = new URL(req.url, "http://mock");
		try {
			if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true, mock: true });
			if (req.method === "GET" && url.pathname === "/v1/pool") {
				const want = url.searchParams.get("model");
				return json(res, 200, { pools: !want || want === poolState.model ? [poolState] : [] });
			}
			const body = await readBody(req);
			if (req.method === "POST" && url.pathname === "/v1/pool/detach") {
				const gpu = Number(body.gpu);
				const rep = poolState.replicas.find((r) => r.gpu === gpu);
				await lat();
				if (rep) rep.state = "detached";
				return json(res, 202, { status: "draining", gpu });
			}
			if (req.method === "POST" && url.pathname === "/v1/pool/attach") {
				const gpu = Number(body.gpu);
				const rep = poolState.replicas.find((r) => r.gpu === gpu);
				await lat();
				if (rep) {
					if (body.pack) rep.pack = String(body.pack);
					rep.state = body.stage ? "staged" : "active";
				}
				return json(res, 200, { status: body.stage ? "staged" : "attached", gpu });
			}
			if (req.method === "POST" && url.pathname === "/v1/pool/promote") {
				const gpu = Number(body.gpu);
				await lat();
				poolState.generation += 1;
				const rolled = [];
				for (const rep of poolState.replicas) {
					if (rep.gpu === gpu) {
						rep.state = "active";
						rep.generation = poolState.generation;
					} else if (body.roll) {
						rep.generation = poolState.generation;
						rolled.push(rep.gpu);
					}
				}
				poolState.pack = poolState.replicas.find((r) => r.gpu === gpu)?.pack ?? poolState.pack;
				return json(res, 200, { status: "promoted", gpu, generation: poolState.generation, rolled });
			}
			if (req.method === "POST" && url.pathname === "/v1/chat/completions") return chat(res, body);
			json(res, 404, { error: { message: `no route ${req.method} ${url.pathname}` } });
		} catch (e) {
			if (!res.headersSent) json(res, 500, { error: { message: String(e) } });
			else res.end();
		}
	});
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	return { server, url: `http://127.0.0.1:${server.address().port}` };
}

// ── the workers: continuous streaming decode + tool calls ──────────────────────────────────────
const recordCheckpointTool = {
	type: "function",
	function: {
		name: "record_checkpoint",
		description: "Record a checkpoint of this session's decode progress.",
		parameters: {
			type: "object",
			properties: {
				session: { type: "integer" },
				step: { type: "integer" },
				summary: { type: "string" },
			},
			required: ["session", "step", "summary"],
		},
	},
};

const decodePrompt = (i, step) =>
	`Session ${i}, step ${step}. Write dense continuous technical prose about GPU decode ` +
	`scheduling, MoE routing and KV reuse. Never stop early, never summarize, keep generating ` +
	`until max tokens.`;

const toolPrompt = (i, step) =>
	`Session ${i}, step ${step}. Call record_checkpoint with session=${i}, step=${step} and a ` +
	`short summary of this decode turn.`;

/** One streaming chat-completions turn. Returns { ok, tokens, finish, toolArgs, toolId }.
 *  ok=false means the stream never reached [DONE]/finish_reason or the HTTP call failed. */
async function streamTurn(baseUrl, apiKey, body) {
	const ctl = new AbortController();
	const signal = AbortSignal.any([ctl.signal, shutdownCtl.signal]);
	const timer = setTimeout(() => ctl.abort(), opts.timeoutS * 1000);
	stats.activeSessions++;
	try {
		const headers = { "content-type": "application/json" };
		if (apiKey) headers.authorization = `Bearer ${apiKey}`;
		const res = await fetch(`${baseUrl}/v1/chat/completions`, {
			method: "POST",
			headers,
			body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true }, reasoning_effort: "none", temperature: 0.2 }),
			signal,
		});
		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			return { ok: false, http: res.status };
		}
		const reader = res.body.getReader();
		const dec = new TextDecoder();
		let buf = "";
		let done = false;
		let finish = null;
		let streamedChunks = 0;
		let exactTokens = null;
		const toolBuf = [];
		let toolId = null;
		while (!done) {
			const { value, done: eof } = await reader.read();
			if (eof) break;
			buf += dec.decode(value, { stream: true });
			let nl;
			while ((nl = buf.indexOf("\n")) >= 0) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				if (!line.startsWith("data:")) continue;
				const payload = line.slice(5).trim();
				if (payload === "[DONE]") { done = true; break; }
				let chunk;
				try { chunk = JSON.parse(payload); } catch { continue; }
				const d = chunk.choices?.[0]?.delta;
				if ((d?.content && d.content.length > 0) || (d?.tool_calls?.length ?? 0) > 0) {
					streamedChunks++;
					recordWindowTokens(1);
				}
				const fr = chunk.choices?.[0]?.finish_reason ?? d?.finish_reason;
				if (fr) finish = fr;
				if (chunk.usage?.completion_tokens) {
					exactTokens = chunk.usage.completion_tokens;
					recordWindowTokens(Math.max(0, exactTokens - streamedChunks));
				}
				for (const tc of d?.tool_calls ?? []) {
					if (tc.id) toolId = tc.id;
					const idx = tc.index ?? 0;
					toolBuf[idx] = (toolBuf[idx] ?? "") + (tc.function?.arguments ?? "");
				}
			}
		}
		const tokens = exactTokens ?? streamedChunks;
		stats.totalTokens += tokens;
		return { ok: done || !!finish, tokens, finish, toolArgs: toolBuf, toolId };
	} finally {
		clearTimeout(timer);
		stats.activeSessions--;
	}
}

/** One session: alternate long decode turns and forced tool-call turns until shutdown. */
async function worker(i, baseUrl, apiKey) {
	let step = 0;
	while (!shuttingDown) {
		try {
			// Decode turn: dense continuous text, no early stop.
			const dec = await streamTurn(baseUrl, apiKey, {
				model: opts.model,
				max_tokens: opts.maxTokens,
				messages: [{ role: "user", content: decodePrompt(i, step) }],
			});
			if (shuttingDown) break;
			if (!dec.ok) {
				stats.errors++;
				await sleep(250);
				continue;
			}
			stats.requestsOk++;

			// Tool-call turn: forced record_checkpoint, arguments assembled across SSE chunks.
			stats.toolCallsAttempted++;
			const tc = await streamTurn(baseUrl, apiKey, {
				model: opts.model,
				max_tokens: Math.min(opts.maxTokens, 256),
				messages: [{ role: "user", content: toolPrompt(i, step) }],
				tools: [recordCheckpointTool],
				tool_choice: { type: "function", function: { name: "record_checkpoint" } },
			});
			if (shuttingDown) break;
			if (!tc.ok) {
				stats.toolCallsDropped++;
				await sleep(250);
				continue;
			}
			stats.requestsOk++;
			const rawArgs = tc.toolArgs[0] ?? "";
			let parsed = null;
			try { parsed = rawArgs ? JSON.parse(rawArgs) : null; } catch { parsed = null; }
			if (!parsed || typeof parsed !== "object") {
				stats.toolCallsDropped++;
				await sleep(250);
				continue;
			}
			stats.toolCallsOk++;
			// Follow-up turn: feed the tool result back and keep streaming.
			const fu = await streamTurn(baseUrl, apiKey, {
				model: opts.model,
				max_tokens: Math.min(opts.maxTokens, 256),
				messages: [
					{ role: "user", content: toolPrompt(i, step) },
					{ role: "assistant", content: null, tool_calls: [{ id: tc.toolId ?? "call_0", type: "function", function: { name: "record_checkpoint", arguments: rawArgs } }] },
					{ role: "tool", tool_call_id: tc.toolId ?? "call_0", content: JSON.stringify(parsed) },
				],
			});
			if (shuttingDown) break;
			if (fu.ok) stats.requestsOk++;
			else stats.errors++;
			step++;
		} catch (e) {
			// Network-level failure or the shutdown abort; never count a clean shutdown.
			if (shuttingDown) break;
			stats.errors++;
			await sleep(250);
		}
	}
}

// ── the ticker: one line per second ────────────────────────────────────────────────────────────
async function refreshPoolLines(baseUrl, apiKey) {
	try {
		const snap = await getPool({ baseUrl, apiKey: apiKey ?? undefined, model: opts.model });
		const entry = snap.pools[0];
		if (!entry) return;
		lastPoolLines = entry.replicas
			.map((r) => `GPU${r.gpu}:${r.state}:g${r.generation}`)
			.join(" | ");
	} catch {
		// keep the last snapshot
	}
}

function startTicker(baseUrl, apiKey) {
	const timer = setInterval(async () => {
		await refreshPoolLines(baseUrl, apiKey);
		const rate = liveTokS();
		stats.peakTokS = Math.max(stats.peakTokS, rate);
		console.log(
			`${stamp()} phase=${phase} sessions ${stats.activeSessions}/${opts.concurrency} ` +
			`tok ${rate.toFixed(0)}/s ok=${stats.requestsOk} ` +
			`tool ${stats.toolCallsOk}/${stats.toolCallsDropped} err=${stats.errors}` +
			(lastPoolLines ? ` | ${lastPoolLines}` : ""),
		);
	}, 1000);
	return () => clearInterval(timer);
}

// ── main ───────────────────────────────────────────────────────────────────────────────────────
const apiKey = await resolvePoolApiKey({ apiKey: opts.apiKey, apiKeyFile: opts.apiKeyFile });
let mock = null;
let baseUrl = opts.router;
let pack = opts.pack;
if (opts.mock) {
	mock = await startMockServer();
	baseUrl = mock.url;
	pack = MOCK_PACK_NEW;
}

console.log("rolling-swap demo — " + (opts.mock ? "mock mode (in-process Basalt stand-in)" : "live mode"));
console.log(`open ${opts.router} in a browser window alongside this terminal to watch the`);
console.log("live decode tok/s chart and MoE honeycomb during the swap.");
console.log(`pool model=${opts.model} concurrency=${opts.concurrency} router=${baseUrl}`);
console.log("");

const stopTicker = startTicker(baseUrl, apiKey);
const workers = Array.from({ length: opts.concurrency }, (_, i) => worker(i, baseUrl, apiKey));

const swapOpts = {
	baseUrl,
	apiKey,
	model: opts.model,
	timeoutS: opts.timeoutS,
	...(opts.canaryGpu !== undefined ? { canaryGpu: opts.canaryGpu } : {}),
	onPhase: (p, detail) => { phase = p; console.log(`  [swap] ${p}: ${detail}`); },
};

// warmup: pure traffic before the swap.
await sleep(opts.warmupS * 1000);

let swap = null;
let swapError = null;
try {
	swap = await rollingSwap(pack, swapOpts);
} catch (e) {
	swapError = e instanceof Error ? e.message : String(e);
	stats.errors++;
}

// hold: let the promoted pack serve, then settle.
phase = "hold";
await sleep(opts.holdS * 1000);
phase = "settle";
await sleep(opts.settleS * 1000);

let back = null;
if (opts.rollBack && swap?.ok) {
	phase = "rollback";
	try {
		back = await rollingSwap(swap.previousPack, swapOpts);
	} catch (e) {
		back = { ok: false, error: e instanceof Error ? e.message : String(e) };
		stats.errors++;
	}
	phase = "settle";
	await sleep(opts.settleS * 1000);
}

// Shutdown: abort in-flight streams; the workers see shuttingDown and do not count the aborts.
shuttingDown = true;
shutdownCtl.abort();
await Promise.allSettled(workers);
stopTicker();

const swapOk = !!swap?.ok && (back ? back.ok !== false : true);
console.log("");
console.log("── summary ──");
console.log(`mode            ${opts.mock ? "mock" : "live"}`);
console.log(`swap            ${swapOk ? "ok" : "FAILED"}${swap ? ` (canary GPU${swap.canaryGpu}, gen ${swap.fromGeneration}->${swap.toGeneration}, rolled [${swap.rolled.join(",")}], ${swap.elapsedS}s)` : ""}${swapError ? ` (${swapError})` : ""}`);
if (back) console.log(`roll-back       ${back.ok ? "ok" : "FAILED"}${back.error ? ` (${back.error})` : ""}`);
console.log(`requests ok     ${stats.requestsOk}`);
console.log(`tool calls      ${stats.toolCallsOk} ok / ${stats.toolCallsDropped} dropped (attempted ${stats.toolCallsAttempted})`);
console.log(`errors          ${stats.errors}`);
console.log(`total tokens    ${stats.totalTokens}`);
const peakRate = liveTokS();
stats.peakTokS = Math.max(stats.peakTokS, peakRate);
console.log(`peak tok/s      ${stats.peakTokS.toFixed(1)}`);

const pass = swapOk && stats.errors === 0 && stats.toolCallsDropped === 0 && stats.toolCallsOk > 0;
mock?.server.close();
process.exit(pass ? 0 : 1);
