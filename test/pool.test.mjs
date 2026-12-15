/**
 * The basalt GPU pool client (pool.ts).
 *
 * One in-process stateful mock Basalt server proves the whole surface without a
 * live engine: the key resolution precedence, the Bearer wire header, the
 * rolling swap's exact request order and phase sequence, the stage-failure
 * rollback, the under-two-replica refusal, the direct op bodies, the
 * PoolHttpError parsing, and the operator lines.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	attachGpu,
	detachGpu,
	formatPoolLines,
	getPool,
	pickCanaryGpu,
	promoteGpu,
	resolvePoolApiKey,
	rollingSwap,
	PoolHttpError,
} from "../.test-build/pool.mjs";

// ---- helpers.

const ENV_KEYS = ["FADE_ORCHESTRATE_API_KEY", "BASALT_API_KEY", "FADE_ORCHESTRATE_API_KEY_FILE", "BASALT_API_KEY_FILE"];

/** Run `fn` with `patch` applied to the pool env keys, restoring the prior values after. */
async function withEnv(patch, fn) {
	const saved = ENV_KEYS.map((k) => [k, process.env[k]]);
	try {
		for (const [k, v] of Object.entries(patch)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		return await fn();
	} finally {
		for (const [k, v] of saved) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}

const makeReplica = (gpu, pack, generation) => ({
	gpu,
	state: "active",
	in_flight: 0,
	loaded: true,
	asleep: false,
	pack,
	generation,
	slots: 8,
	error: null,
});

/**
 * A stateful mock Basalt pool server. Records every request, answers the four
 * pool endpoints out of mutable state, and can be told to refuse the next
 * stage attach (or to answer any attach with a configured error) so the
 * rollback and error paths are provable.
 */
function startMockPool({ token, replicas = [0, 1], pack = "old-pack", generation = 1, model = "m", unwrapped = false, poolReply } = {}) {
	const calls = [];
	const state = {
		token,
		failAttach: null, // { status, body } consumed by the next stage attach
		errAttach: null, // { status, body?, text? } answered on every attach
		unwrapped,
		poolReply, // when set, GET /v1/pool answers 200 with this body instead of the snapshot
		pools: [{ model, generation, pack, replicas: replicas.map((g) => makeReplica(g, pack, generation)) }],
	};
	const server = http.createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => {
			raw += c;
		});
		req.on("end", () => {
			const body = raw === "" ? {} : JSON.parse(raw);
			const path = req.url.split("?")[0];
			calls.push({ method: req.method, path, body, headers: req.headers });
			const send = (status, obj, text) => {
				res.writeHead(status, { "content-type": text === undefined ? "application/json" : "text/plain" });
				res.end(text === undefined ? JSON.stringify(obj) : text);
			};
			if (state.token && req.headers.authorization !== `Bearer ${state.token}`) {
				return send(401, { error: { message: "bad token" } });
			}
			const entry = state.pools[0];
			if (req.method === "GET" && path === "/v1/pool") {
				if (state.poolReply !== undefined) {
					// "" is the empty-body case; any other value is sent as its JSON body.
					return state.poolReply === "" ? send(200, undefined, "") : send(200, state.poolReply);
				}
				// A real Basalt answers a ?model= query with the bare PoolEntry, not a snapshot.
				if (state.unwrapped) return send(200, state.pools[0]);
				return send(200, { pools: state.pools });
			}
			if (req.method === "POST" && path === "/v1/pool/detach") {
				const rep = entry.replicas.find((r) => r.gpu === body.gpu);
				if (!rep) return send(404, { error: { message: `gpu ${body.gpu} is not in the pool` } });
				rep.state = "detached";
				return send(200, { status: "detached", gpu: body.gpu, elapsed_s: 0.1, pool: entry });
			}
			if (req.method === "POST" && path === "/v1/pool/attach") {
				if (state.errAttach) {
					const e = state.errAttach;
					return send(e.status, e.body, e.text);
				}
				const rep = entry.replicas.find((r) => r.gpu === body.gpu);
				if (!rep) return send(404, { error: { message: `gpu ${body.gpu} is not in the pool` } });
				if (body.stage && state.failAttach) {
					const fail = state.failAttach;
					state.failAttach = null;
					return send(fail.status, fail.body);
				}
				if (body.pack) rep.pack = body.pack;
				rep.state = body.stage ? "staged" : "active";
				return send(200, { status: body.stage ? "staged" : "attached", gpu: body.gpu, elapsed_s: 0.2, pool: entry });
			}
			if (req.method === "POST" && path === "/v1/pool/promote") {
				const rep = entry.replicas.find((r) => r.gpu === body.gpu);
				if (!rep) return send(404, { error: { message: `gpu ${body.gpu} is not in the pool` } });
				entry.generation += 1;
				entry.pack = rep.pack;
				const rolled = [];
				for (const r of entry.replicas) {
					if (r.gpu !== body.gpu) {
						r.pack = rep.pack;
						rolled.push(r.gpu);
					}
					r.generation = entry.generation;
					r.state = "active";
				}
				return send(200, { status: "promoted", gpu: body.gpu, generation: entry.generation, rolled, failed: {}, elapsed_s: 0.3, pool: entry });
			}
			send(404, { error: { message: `no route ${req.method} ${path}` } });
		});
	});
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const baseUrl = `http://127.0.0.1:${server.address().port}`;
			resolve({ server, baseUrl, calls, state, close: () => new Promise((r) => server.close(() => r(null))) });
		});
	});
}

// ---- 1. key resolution and the wire auth header.

test("resolvePoolApiKey: explicit key, then the two env names, then the key file, else undefined", async () => {
	await withEnv({ FADE_ORCHESTRATE_API_KEY: undefined, BASALT_API_KEY: undefined, FADE_ORCHESTRATE_API_KEY_FILE: undefined, BASALT_API_KEY_FILE: undefined }, async () => {
		// Nothing set: no key, which the request path reads as "no auth header".
		assert.equal(await resolvePoolApiKey(), undefined);
		assert.equal(await resolvePoolApiKey({}), undefined);

		const dir = await mkdtemp(join(tmpdir(), "pool-key-"));
		const keyFile = join(dir, "key");
		await writeFile(keyFile, "file-key\nsecond-line\n");

		// Env precedence: BASALT_API_KEY alone, then FADE_ORCHESTRATE_API_KEY wins.
		process.env.BASALT_API_KEY = "basalt-env";
		assert.equal(await resolvePoolApiKey(), "basalt-env");
		process.env.FADE_ORCHESTRATE_API_KEY = "fade-env";
		assert.equal(await resolvePoolApiKey(), "fade-env");
		// An explicit key beats both env names.
		assert.equal(await resolvePoolApiKey({ apiKey: "explicit" }), "explicit");

		// File resolution: first line, trimmed, trailing newline dropped.
		delete process.env.FADE_ORCHESTRATE_API_KEY;
		delete process.env.BASALT_API_KEY;
		assert.equal(await resolvePoolApiKey({ apiKeyFile: keyFile }), "file-key");
		process.env.FADE_ORCHESTRATE_API_KEY_FILE = keyFile;
		assert.equal(await resolvePoolApiKey(), "file-key");
		delete process.env.FADE_ORCHESTRATE_API_KEY_FILE;
		process.env.BASALT_API_KEY_FILE = keyFile;
		assert.equal(await resolvePoolApiKey(), "file-key");
		// An explicit apiKeyFile beats the env file names.
		process.env.BASALT_API_KEY_FILE = join(dir, "missing");
		assert.equal(await resolvePoolApiKey({ apiKeyFile: keyFile }), "file-key");

		// A missing file and an empty file are both "no key", never a throw.
		delete process.env.BASALT_API_KEY_FILE;
		assert.equal(await resolvePoolApiKey({ apiKeyFile: join(dir, "missing") }), undefined);
		const emptyFile = join(dir, "empty");
		await writeFile(emptyFile, "\n");
		assert.equal(await resolvePoolApiKey({ apiKeyFile: emptyFile }), undefined);
	});
});

test("getPool sends the Bearer header when a key resolves; the mock refuses a keyless call", async () => {
	await withEnv({ FADE_ORCHESTRATE_API_KEY: undefined, BASALT_API_KEY: undefined, FADE_ORCHESTRATE_API_KEY_FILE: undefined, BASALT_API_KEY_FILE: undefined }, async () => {
		const mock = await startMockPool({ token: "tok-123" });
		try {
			const snap = await getPool({ baseUrl: mock.baseUrl, apiKey: "tok-123" });
			assert.equal(snap.pools.length, 1);
			assert.equal(mock.calls[0].headers.authorization, "Bearer tok-123");
			await assert.rejects(getPool({ baseUrl: mock.baseUrl }), (e) => e instanceof PoolHttpError && e.status === 401);
		} finally {
			await mock.close();
		}
	});
});

// ---- 1b. the unwrapped PoolEntry shape a real Basalt returns for ?model=.

test("getPool and rollingSwap normalize the bare PoolEntry a real Basalt returns for ?model=", async () => {
	const mock = await startMockPool({ replicas: [0, 1], pack: "old-pack", generation: 1, model: "m", unwrapped: true });
	try {
		// getPool wraps the bare entry into a one-pool snapshot instead of returning it raw.
		const snap = await getPool({ baseUrl: mock.baseUrl, model: "m" });
		assert.equal(snap.pools.length, 1);
		assert.equal(snap.pools[0].model, "m");
		assert.equal(snap.pools[0].pack, "old-pack");
		assert.equal(snap.pools[0].replicas.length, 2);

		// rollingSwap reads .pools off the normalized snapshot and completes end to end.
		const res = await rollingSwap("new-pack", { baseUrl: mock.baseUrl, model: "m", canaryGpu: 1 });
		assert.equal(res.ok, true);
		assert.equal(res.canaryGpu, 1);
		assert.equal(res.previousPack, "old-pack");
		assert.equal(res.nextPack, "new-pack");
		assert.equal(res.toGeneration, 2);
		assert.deepEqual(res.rolled, [0]);
		const entry = mock.state.pools[0];
		assert.equal(entry.generation, 2);
		assert.equal(entry.pack, "new-pack");
		assert.deepEqual(entry.replicas.map((r) => [r.gpu, r.state]), [[0, "active"], [1, "active"]]);
	} finally {
		await mock.close();
	}
});

// ---- 1c. a 200 whose body is not an object is an empty snapshot, never a throw.

test("getPool returns an empty snapshot when GET /v1/pool answers 200 with null, an empty body, or a primitive", async () => {
	for (const poolReply of [null, "", 42]) {
		const mock = await startMockPool({ poolReply });
		try {
			const snap = await getPool({ baseUrl: mock.baseUrl });
			assert.deepEqual(snap, { pools: [] });
		} finally {
			await mock.close();
		}
	}
});

// ---- 2. the happy-path rolling swap.

test("rollingSwap on 2 active GPUs: exact wire order, phase sequence, and a rolled generation", async () => {
	const mock = await startMockPool({ replicas: [0, 1], pack: "old-pack", generation: 1 });
	const phases = [];
	try {
		const res = await rollingSwap("new-pack", {
			baseUrl: mock.baseUrl,
			canaryGpu: 1,
			onPhase: (phase, detail) => phases.push([phase, detail]),
		});

		// The exact request order on the wire.
		assert.deepEqual(
			mock.calls.map((c) => `${c.method} ${c.path}`),
			["GET /v1/pool", "POST /v1/pool/detach", "POST /v1/pool/attach", "POST /v1/pool/promote"],
		);
		// The result shape.
		assert.equal(res.ok, true);
		assert.equal(res.canaryGpu, 1);
		assert.equal(res.previousPack, "old-pack");
		assert.equal(res.nextPack, "new-pack");
		assert.equal(res.fromGeneration, 1);
		assert.equal(res.toGeneration, 2);
		assert.deepEqual(res.rolled, [0]);
		assert.deepEqual(res.failed, {});
		assert.equal(res.rolledBack, false);
		assert.ok(res.elapsedS >= 0, `elapsedS must be non-negative, got ${res.elapsedS}`);
		// The phase callback sequence, in order.
		assert.deepEqual(phases.map((p) => p[0]), ["inspect", "detach", "stage", "promote"]);
		// The wire bodies: detach waits, attach stages the new pack, promote rolls.
		const [, detach, attach, promote] = mock.calls;
		assert.equal(detach.body.gpu, 1);
		assert.equal(detach.body.wait, true);
		assert.equal(attach.body.gpu, 1);
		assert.equal(attach.body.pack, "new-pack");
		assert.equal(attach.body.stage, true);
		assert.equal(promote.body.gpu, 1);
		assert.equal(promote.body.roll, true);
		// The pool ends with both GPUs active on the new pack, generation 2.
		const entry = mock.state.pools[0];
		assert.equal(entry.generation, 2);
		assert.equal(entry.pack, "new-pack");
		assert.deepEqual(entry.replicas.map((r) => [r.gpu, r.state]), [[0, "active"], [1, "active"]]);
		assert.ok(entry.replicas.every((r) => r.pack === "new-pack" && r.generation === 2));
	} finally {
		await mock.close();
	}
});

// ---- 3. stage failure rolls the canary back.

test("a 403 stage refusal rolls the canary back onto the previous pack", async () => {
	const mock = await startMockPool({ replicas: [0, 1], pack: "old-pack" });
	mock.state.failAttach = { status: 403, body: { error: { message: "dynamic-model-dir is not enabled on this engine" } } };
	try {
		const res = await rollingSwap("new-pack", { baseUrl: mock.baseUrl, canaryGpu: 1 });
		assert.equal(res.ok, false);
		assert.equal(res.rolledBack, true);
		assert.equal(res.canaryGpu, 1);
		assert.equal(res.previousPack, "old-pack");
		assert.equal(res.nextPack, "new-pack");
		assert.ok(res.error.includes("stage failed"), res.error);
		assert.ok(res.error.includes("dynamic-model-dir"), res.error);
		// Wire order: inspect, detach, the failed stage, then the rollback attach. No promote.
		assert.deepEqual(
			mock.calls.map((c) => `${c.method} ${c.path}`),
			["GET /v1/pool", "POST /v1/pool/detach", "POST /v1/pool/attach", "POST /v1/pool/attach"],
		);
		const [, , stage, rollback] = mock.calls;
		assert.equal(stage.body.stage, true);
		assert.equal(rollback.body.gpu, 1);
		assert.equal(rollback.body.pack, "old-pack");
		// stage: false is falsy, so the client omits the key entirely on the wire.
		assert.equal(rollback.body.stage, undefined);
	} finally {
		await mock.close();
	}
});

test("a 503 stage error rolls the canary back too", async () => {
	const mock = await startMockPool({ replicas: [0, 1], pack: "old-pack" });
	mock.state.failAttach = { status: 503, body: { error: "engine busy" } };
	try {
		const res = await rollingSwap("new-pack", { baseUrl: mock.baseUrl, canaryGpu: 1 });
		assert.equal(res.ok, false);
		assert.equal(res.rolledBack, true);
		assert.ok(res.error.includes("engine busy"), res.error);
		assert.deepEqual(
			mock.calls.map((c) => `${c.method} ${c.path}`),
			["GET /v1/pool", "POST /v1/pool/detach", "POST /v1/pool/attach", "POST /v1/pool/attach"],
		);
		const rollback = mock.calls[3];
		assert.equal(rollback.body.pack, "old-pack");
	} finally {
		await mock.close();
	}
});

// ---- 4. an under-two-replica pool refuses without mutating.

test("a pool with fewer than 2 active replicas refuses a rolling swap and mutates nothing", async () => {
	const mock = await startMockPool({ replicas: [0], pack: "old-pack", generation: 1 });
	try {
		await assert.rejects(rollingSwap("new-pack", { baseUrl: mock.baseUrl }), /at least 2/);
		// Only the census was read: no detach, no attach, no promote.
		assert.deepEqual(mock.calls.map((c) => `${c.method} ${c.path}`), ["GET /v1/pool"]);
		const entry = mock.state.pools[0];
		assert.equal(entry.replicas[0].state, "active");
		assert.equal(entry.generation, 1);
		assert.equal(entry.pack, "old-pack");
		// pickCanaryGpu refuses the same pool directly, and a preferred GPU outside it.
		assert.throws(() => pickCanaryGpu(entry), /at least 2/);
		assert.throws(() => pickCanaryGpu(entry, 5), /not in the pool/);
		// With two actives the pick is the highest active GPU, or the preferred one.
		const two = { model: "m", generation: 1, pack: "p", replicas: [makeReplica(0, "p", 1), makeReplica(1, "p", 1)] };
		assert.equal(pickCanaryGpu(two), 1);
		assert.equal(pickCanaryGpu(two, 0), 0);
	} finally {
		await mock.close();
	}
});

// ---- 5. the direct ops, the error shape, and the operator lines.

test("detachGpu, attachGpu and promoteGpu carry the exact wire bodies", async () => {
	const mock = await startMockPool({ replicas: [0, 1] });
	try {
		const d = await detachGpu(1, { baseUrl: mock.baseUrl, wait: true, force: true, timeoutS: 30 });
		assert.equal(d.status, "detached");
		assert.deepEqual(mock.calls[0].body, { gpu: 1, wait: true, force: true, timeout_s: 30 });

		const a = await attachGpu(1, { baseUrl: mock.baseUrl, pack: "new-pack", stage: true });
		assert.equal(a.status, "staged");
		assert.deepEqual(mock.calls[1].body, { gpu: 1, pack: "new-pack", stage: true });

		const p = await promoteGpu(1, { baseUrl: mock.baseUrl, roll: true });
		assert.equal(p.status, "promoted");
		assert.equal(p.generation, 2);
		assert.deepEqual(mock.calls[2].body, { gpu: 1, roll: true });
	} finally {
		await mock.close();
	}
});

test("PoolHttpError carries the status, the parsed body, and the server's message", async () => {
	const mock = await startMockPool({ replicas: [0, 1] });
	try {
		// An unknown GPU: 404 with a structured error object.
		await assert.rejects(attachGpu(9, { baseUrl: mock.baseUrl, pack: "x" }), (e) => {
			assert.ok(e instanceof PoolHttpError);
			assert.equal(e.status, 404);
			assert.equal(e.message, "gpu 9 is not in the pool");
			assert.deepEqual(e.body, { error: { message: "gpu 9 is not in the pool" } });
			return true;
		});
		// A bare error string is the message.
		mock.state.errAttach = { status: 500, body: { error: "engine busy" } };
		await assert.rejects(attachGpu(0, { baseUrl: mock.baseUrl }), (e) => {
			assert.ok(e instanceof PoolHttpError);
			assert.equal(e.status, 500);
			assert.equal(e.message, "engine busy");
			return true;
		});
		// Non-JSON text is the message, never a truncated blob.
		mock.state.errAttach = { status: 502, text: "bad gateway" };
		await assert.rejects(attachGpu(0, { baseUrl: mock.baseUrl }), (e) => {
			assert.ok(e instanceof PoolHttpError);
			assert.equal(e.status, 502);
			assert.equal(e.message, "bad gateway");
			return true;
		});
	} finally {
		await mock.close();
	}
});

test("formatPoolLines renders one line per replica with the pack basename", () => {
	const snap = {
		pools: [
			{
				model: "m",
				generation: 2,
				pack: "/packs/new",
				replicas: [
					{ gpu: 0, state: "active", in_flight: 3, loaded: true, asleep: false, pack: "/packs/old", generation: 1, slots: 8, error: null },
					{ gpu: 1, state: "staged", in_flight: 0, loaded: true, asleep: false, pack: "/packs/new", generation: 2, slots: 8, error: null },
				],
			},
		],
	};
	assert.deepEqual(formatPoolLines(snap), [
		"GPU 0 · active · gen 1 · slots 8 · in_flight 3 · old",
		"GPU 1 · staged · gen 2 · slots 8 · in_flight 0 · new",
	]);
	assert.deepEqual(formatPoolLines({ pools: [] }), []);
});