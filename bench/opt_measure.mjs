#!/usr/bin/env node
/**
 * Paired-sample hot-path harness for the multi-pass optimization run (requirement r4).
 *
 * Timing metric (documented): per metric, R=9 paired rounds in ONE process — each round
 * measures the prev-pass bundle and the working-tree bundle back to back at I=200k
 * iterations (min of 2 sub-rounds); the recorded value is the median of the 9 rounds.
 * Pairing inside one process removes the cross-process JIT variance that made a 2%
 * gate fire on noise.
 *
 * Modes:
 *   node bench/opt_measure.mjs --pass=N   measure pass N (prev = HEAD for N=1, else the
 *                                         bench/prev-src snapshot), gate, append one P
 *                                         row, snapshot src for pass N+1
 *   node bench/opt_measure.mjs           verify only: measure + gate, append nothing
 *
 * Gate: any metric worse by >2% fails the run and appends nothing — no exemption.
 * Stop: the first accepted pass whose MEDIAN gain across metrics is <2% appends a STOP row,
 * and pass 8 stops on budget. Passes are 1-8, strictly in sequence, never after a STOP.
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESULTS = join(ROOT, "bench", "opt-results.md");
const PREV = join(ROOT, "bench", "prev-src");
const passArg = args0().find((a) => a.startsWith("--pass="));
const PASS = passArg ? Number(passArg.slice(7)) : null;

// ONE documented stopping rule: passes are 1-8, strictly in sequence, and never after a
// STOP row. The run stops at the first pass whose median gain is under 2%, or at pass 8.
const resultsText = existsSync(RESULTS) ? readFileSync(RESULTS, "utf8") : "";
const pLines = resultsText.split("\n").filter((l) => /^P\d+ /.test(l));
const lastP = pLines.length ? Number(/^P(\d+) /.exec(pLines[pLines.length - 1])[1]) : 0;
const stopped = resultsText.split("\n").some((l) => l.startsWith("STOP "));
if (PASS !== null) {
	if (!Number.isInteger(PASS) || PASS < 1 || PASS > 8) {
		console.error("pass must be an integer in 1-8");
		process.exit(1);
	}
	if (stopped) {
		console.error("the run has stopped; no further passes");
		process.exit(1);
	}
	if (PASS !== lastP + 1) {
		console.error(`out of sequence: expected pass ${lastP + 1}, got ${PASS}`);
		process.exit(1);
	}
}
function args0() {
	return process.argv.slice(2);
}

const YML = [
	"providers:",
	"  coder-gpu1:",
	"    baseUrl: http://127.0.0.1:18001",
	"    api: openai-completions",
	"    models:",
	"      - coder-gpu1",
].join("\n");
const HEALTH = { model: "flash-next", loaded: true, status: "ok" };
const HOSTILE = { model: "flash-next", loaded: true, status: "cuda_fatal" };
const TASK_IN = { agent: "reviewer", items: [{ agent: "reviewer:deep" }, { kind: "frontier-reviewer" }] };
const TASK_OUT = { items: [{ agent: "coder-gpu1" }] };
const REPLICA = (gpu) => ({ gpu, state: "active", in_flight: 0, loaded: true, asleep: false, pack: "/models/flash-next", generation: 1, slots: 4, error: null });
const POOL = { model: "flash-next", generation: 1, pack: "/models/flash-next", replicas: [REPLICA(0), REPLICA(1)] };
const SNAP = { pools: [POOL] };

/** Bundle a src tree in a UNIQUE temp dir, import it, and remove only that dir. */
async function loadSide(srcDir) {
	const work = mkdtempSync(join(ROOT, "bench", ".opt-"));
	try {
		const entries = readdirSync(srcDir).map((f) => join(srcDir, f));
		execFileSync("npx", ["--no-install", "esbuild", ...entries, "--bundle", "--format=esm", "--platform=node", `--outdir=${join(work, "out")}`, "--out-extension:.js=.mjs"], { cwd: ROOT, stdio: "pipe" });
		const [router, lane, pool, moe] = await Promise.all([
			import(join(work, "out", "router.mjs")),
			import(join(work, "out", "lane.mjs")),
			import(join(work, "out", "pool.mjs")),
			import(join(work, "out", "moe.mjs")),
		]);
		return { router, lane, pool, moe };
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

/** The prev-pass side: HEAD's src for pass 1, the bench/prev-src snapshot otherwise. */
async function loadPrev() {
	const work = mkdtempSync(join(ROOT, "bench", ".opt-"));
	try {
		const srcDir = join(work, "src");
		mkdirSync(srcDir);
		if (PASS === 1 || PASS === null) {
			for (const f of readdirSync(join(ROOT, "src"))) writeFileSync(join(srcDir, f), execFileSync("git", ["-C", ROOT, "show", `HEAD:src/${f}`]));
		} else {
			for (const f of readdirSync(PREV)) writeFileSync(join(srcDir, f), readFileSync(join(PREV, f)));
		}
		return await loadSide(srcDir);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

const ITERS = 200_000;
const ROUNDS = 9;
const median = (a) => {
	const s = [...a].sort((x, y) => x - y);
	return s[Math.floor(s.length / 2)];
};
const once = (fn, iters) => {
	const t0 = process.hrtime.bigint();
	for (let i = 0; i < iters; i++) fn();
	return Number(process.hrtime.bigint() - t0) / iters;
};
const timed = (fn, iters) => {
	fn(iters);
	return Math.min(once(fn, iters), once(fn, iters));
};
/** Paired rounds: prev side and tree side alternate inside one process. */
const paired = (fnO, fnT, iters = ITERS, rounds = ROUNDS) => {
	const o = [];
	const t = [];
	for (let r = 0; r < rounds; r++) {
		o.push(timed(fnO, iters));
		t.push(timed(fnT, iters));
	}
	return { before: median(o), after: median(t) };
};

const prev = await loadPrev();
const tree = await loadSide(join(ROOT, "src"));

const runs = [
	{ id: "sv", fnO: () => prev.router.serveVerdict(HEALTH), fnT: () => tree.router.serveVerdict(HEALTH) },
	{ id: "sh", fnO: () => prev.router.serveVerdict(HOSTILE), fnT: () => tree.router.serveVerdict(HOSTILE) },
	{ id: "sw", fnO: () => prev.router.switchPlan("flash-next", "deepseek"), fnT: () => tree.router
.switchPlan("flash-next", "deepseek") },
	{ id: "vf", fnO: () => prev.router.verifyTrigger("frontier", { op: "report" }), fnT: () => tree.router.verifyTrigger("frontier", { op: "report" }) },
	{ id: "vt", fnO: () => prev.router.verifyTrigger("task", TASK_IN), fnT: () => tree.router.verifyTrigger("task", TASK_IN), iters: 1_000_000 },
	{ id: "vo", fnO: () => prev.router.verifyTrigger("task", TASK_OUT), fnT: () => tree.router.verifyTrigger("task", TASK_OUT), iters: 1_000_000 },
	{ id: "pb", fnO: () => prev.lane.parseProviderBlocks(YML), fnT: () => tree.lane.parseProviderBlocks(YML), iters: 1_000_000 },
	{ id: "rs", fnO: () => prev.lane.resolveLaneSpec("coder-gpu1/coder-gpu1", YML, {}), fnT: () => tree.lane.resolveLaneSpec("coder-gpu1/coder-gpu1", YML, {}) },
	{ id: "se", fnO: () => prev.lane.substituteEnv("${HOME}/x", { HOME: "/h" }), fnT: () => tree.lane.substituteEnv("${HOME}/x", { HOME: "/h" }), iters: 1_000_000 },
	{ id: "ss", fnO: () => prev.lane.splitSpec("provider/model"), fnT: () => tree.lane.splitSpec("provider/model"), iters: 1_000_000 },
	{ id: "fs", fnO: () => prev.router.flipState(undefined, 120_000), fnT: () => tree.router.flipState(undefined, 120_000) },
	{ id: "pc", fnO: () => prev.pool.pickCanaryGpu(POOL), fnT: () => tree.pool.pickCanaryGpu(POOL) },
	{ id: "pn", fnO: () => prev.pool.packName("/models/flash-next"), fnT: () => tree.pool.packName("/models/flash-next"), iters: 1_000_000 },
	{ id: "fp", fnO: () => prev.pool.formatPoolLines(SNAP), fnT: () => tree.pool.formatPoolLines(SNAP) },
	{ id: "ep", fnO: () => prev.moe.engineProof(), fnT: () => tree.moe.engineProof(), iters: 5_000, rounds: 15 },
	{ id: "pe", fnO: () => prev.moe.processStartEpoch(process.pid), fnT: () => tree.moe.processStartEpoch(process.pid), iters: 5_000, rounds: 15 },
];
const results = runs.map((r) => ({ id: r.id, ...paired(r.fnO, r.fnT, r.iters, r.rounds) }));

for (const r of results) {
	if (!Number.isFinite(r.before) || !Number.isFinite(r.after) || r.before <= 0 || r.after <= 0) throw new Error(`metric ${r.id} measured ${r.before}/${r.after}`);
}
let regressed = false;
const deltas = [];
for (const r of results) {
	const d = (r.after - r.before) / r.before;
	if (d > 0.02) regressed = true;
	deltas.push(`${r.id}=${(d * 100).toFixed(1)}`);
}
const fmt = (k) => results.map((r) => `${r.id}:${r[k].toFixed(1)}`).join(",");
if (PASS === null) {
	console.log(`before=${fmt("before")}`);
	console.log(`after=${fmt("after")}`);
	console.log(`delta=${deltas.join(" ")}`);
	if (regressed) {
		console.error("regression >2% on at least one metric");
		process.exit(1);
	}
	process.exit(0);
}
console.log(`delta=${deltas.join(" ")}`);
// The >2% gate applies to EVERY metric, no exemption: a pass that regresses any metric is
// not accepted, whatever the source delta is.
if (regressed) {
	console.error("regression >2% on at least one metric; nothing recorded");
	process.exit(1);
}
const testsOut = execFileSync("npm", ["test"], { cwd: ROOT, encoding: "utf8" });
const testsOk = /# fail 0/.test(testsOut);
execFileSync("./node_modules/.bin/tsc", ["-p", "tsconfig.json"], { cwd: ROOT, stdio: "pipe" });
const iso = new Date().toISOString();
appendFileSync(RESULTS, `P${PASS} ${iso} before=${fmt("before")} after=${fmt("after")} delta=${deltas.join(" ")} tests=${testsOk ? "fail0" : "FAIL"} tsc=ok\n`);
// Plateau = the median improvement across metrics is under 2%. The median, not "every
// metric": identical code can show a favorable 2-5% outlier on one metric, which is noise
// in our favor, not continued progress.
const gains = results.map((r) => (r.before - r.after) / r.before).sort((x, y) => x - y);
const medianGain = gains[Math.floor(gains.length / 2)];
if (medianGain < 0.02) appendFileSync(RESULTS, `STOP pass=${PASS} median improvement ${(medianGain * 100).toFixed(1)}% < 2%\n`);
else if (PASS === 8) appendFileSync(RESULTS, `STOP pass=8 pass budget exhausted\n`);
rmSync(PREV, { recursive: true, force: true });
mkdirSync(PREV);
for (const f of readdirSync(join(ROOT, "src"))) writeFileSync(join(PREV, f), readFileSync(join(ROOT, "src", f)));
console.log(`delta=${deltas.join(" ")}`);