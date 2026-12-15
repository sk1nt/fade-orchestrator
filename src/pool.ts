/**
 * The basalt GPU pool client: the `/v1/pool*` HTTP surface, independent of the lane supervisor.
 *
 * Everything here speaks to the engine's own pool endpoints — `GET /v1/pool`, `POST
 * /v1/pool/detach`, `POST /v1/pool/attach`, `POST /v1/pool/promote` — and nothing else. The
 * base URL is the router's (`ROUTER` from ./router.ts) unless a caller names one, so a rig
 * can point the whole client at a stub without touching the lane plane.
 *
 * The rolling swap is the one multi-step act: inspect the pool, detach the canary GPU, stage
 * the new pack on it, then promote with a roll so the rest of the pool follows. A staging
 * failure rolls the canary back onto the previous pack before the result is returned, so a
 * failed swap never leaves the canary parked on a pack that never served.
 */
import { readFile } from "node:fs/promises";
import { ROUTER } from "./router.ts";

export interface PoolReplica {
	gpu: number;
	state: string;
	in_flight: number;
	loaded: boolean;
	asleep: boolean;
	pack: string;
	generation: number;
	slots: number;
	error: string | null;
}

export interface PoolEntry {
	model: string;
	generation: number;
	pack: string;
	replicas: PoolReplica[];
}

export interface PoolSnapshot {
	pools: PoolEntry[];
}

export interface PoolClientOpts {
	baseUrl?: string;
	apiKey?: string;
	apiKeyFile?: string;
	model?: string;
	timeoutMs?: number;
}

export type RollingSwapPhase = "inspect" | "detach" | "stage" | "promote" | "rollback";

export interface RollingSwapOpts extends PoolClientOpts {
	canaryGpu?: number;
	timeoutS?: number;
	onPhase?: (phase: RollingSwapPhase, detail: string) => void;
}

export interface RollingSwapResult {
	ok: boolean;
	canaryGpu: number;
	previousPack: string;
	nextPack: string;
	fromGeneration: number;
	toGeneration: number;
	rolled: number[];
	failed: Record<string, string>;
	rolledBack: boolean;
	elapsedS: number;
	phaseElapsedS: Partial<Record<RollingSwapPhase, number>>;
	pool?: PoolEntry;
	error?: string;
}

/** A non-2xx answer from the pool surface, with the status and the parsed body attached. */
export class PoolHttpError extends Error {
	status: number;
	body?: unknown;
	constructor(status: number, message: string, body?: unknown) {
		super(message);
		this.name = "PoolHttpError";
		this.status = status;
		this.body = body;
	}
}


/** The request deadline. An explicit `timeoutMs` wins; otherwise the operation's own
 *  `timeoutS` (floored at 60 s) plus a 15 s margin, so a synchronous attach or promote is
 *  never aborted by a short read timeout while the engine is still working. */
const requestTimeoutMs = (opts: PoolClientOpts & { timeoutS?: number } = {}): number =>
	opts.timeoutMs ?? (Math.max(opts.timeoutS ?? 60, 60) + 15) * 1000;

/** The API key, in precedence order: an explicit key, then the two env names, then the first
 *  line of the file named by `apiKeyFile` or either env file name. `undefined` when none is
 *  set, which the request path reads as "no auth header". */
export async function resolvePoolApiKey(opts?: Pick<PoolClientOpts, "apiKey" | "apiKeyFile">): Promise<string | undefined> {
	if (opts?.apiKey) return opts.apiKey;
	const envKey = process.env.FADE_ORCHESTRATE_API_KEY ?? process.env.BASALT_API_KEY;
	if (envKey) return envKey;
	const file = opts?.apiKeyFile ?? process.env.FADE_ORCHESTRATE_API_KEY_FILE ?? process.env.BASALT_API_KEY_FILE;
	if (!file) return undefined;
	try {
		const text = await readFile(file, "utf8");
		const line = text.split(/\r?\n/)[0]?.trim() ?? "";
		return line || undefined;
	} catch {
		return undefined;
	}
}

/** One pool request: auth header when a key resolves, the operation deadline, and a clean
 *  `PoolHttpError` on any non-2xx. The error message is the server's `error.message` (or a
 *  bare `error` string, or the raw text), never a truncated JSON blob. */
async function poolRequest<T>(
	method: "GET" | "POST",
	path: string,
	opts: PoolClientOpts & { timeoutS?: number },
	body?: Record<string, unknown>,
): Promise<T> {
	const key = await resolvePoolApiKey(opts);
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (key) headers.authorization = `Bearer ${key}`;
	const res = await fetch(`${opts?.baseUrl ?? process.env.FADE_ORCHESTRATE_ROUTER ?? ROUTER}${path}`, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(requestTimeoutMs(opts)),
	});
	const text = await res.text();
	let parsed: unknown = undefined;
	try {
		parsed = text === "" ? undefined : JSON.parse(text);
	} catch {
		parsed = undefined;
	}
	if (!res.ok) {
		const err = parsed as { error?: { message?: string } | string } | null;
		const message =
			(err?.error && typeof err.error === "object" && err.error.message) ||
			(err?.error && typeof err.error === "string" && err.error) ||
			(text.trim() || `http ${res.status}`);
		throw new PoolHttpError(res.status, message, parsed);
	}
	return parsed as T;
}

/** The pool census, all models or one when `opts.model` names it. A real Basalt answers a
 *  `?model=` query with the bare `PoolEntry` object, not a `{ pools: [...] }` snapshot, so both
 *  shapes are normalized here and every caller can read `.pools` without a guard. */
export async function getPool(opts?: PoolClientOpts): Promise<PoolSnapshot> {
	const qs = opts?.model ? `?model=${encodeURIComponent(opts.model)}` : "";
	const raw = await poolRequest<PoolSnapshot | PoolEntry>("GET", `/v1/pool${qs}`, opts ?? {});
	if (!raw || typeof raw !== "object") return { pools: [] };
	if (Array.isArray((raw as PoolSnapshot).pools)) return raw as PoolSnapshot;
	if (raw && typeof (raw as PoolEntry).model === "string" && Array.isArray((raw as PoolEntry).replicas)) {
		return { pools: [raw as PoolEntry] };
	}
	return { pools: [] };
}

/** Detach one GPU from its pool. `wait` holds the request until the drain settles; a 202
 *  answer is the draining status and is returned as-is. */
export async function detachGpu(
	gpu: number,
	opts?: PoolClientOpts & { sleep?: boolean; wait?: boolean; force?: boolean; timeoutS?: number },
): Promise<{ status: string; gpu: number; elapsed_s?: number; pool?: PoolEntry }> {
	return poolRequest("POST", "/v1/pool/detach", opts ?? {}, {
		gpu,
		...(opts?.model ? { model: opts.model } : {}),
		...(opts?.sleep ? { sleep: true } : {}),
		...(opts?.wait ? { wait: true } : {}),
		...(opts?.force ? { force: true } : {}),
		...(opts?.timeoutS !== undefined ? { timeout_s: opts.timeoutS } : {}),
	});
}

/** Attach one GPU to its pool, optionally staging a pack without promoting it. */
export async function attachGpu(
	gpu: number,
	opts?: PoolClientOpts & { pack?: string; stage?: boolean; promote?: boolean; roll?: boolean; timeoutS?: number },
): Promise<{ status: string; gpu: number; elapsed_s?: number; pool?: PoolEntry }> {
	return poolRequest("POST", "/v1/pool/attach", opts ?? {}, {
		gpu,
		...(opts?.model ? { model: opts.model } : {}),
		...(opts?.pack ? { pack: opts.pack } : {}),
		...(opts?.stage ? { stage: true } : {}),
		...(opts?.promote ? { promote: true } : {}),
		...(opts?.roll ? { roll: true } : {}),
		...(opts?.timeoutS !== undefined ? { timeout_s: opts.timeoutS } : {}),
	});
}

/** Promote one GPU's staged pack, rolling the rest of the pool when `roll` is set. */
export async function promoteGpu(
	gpu: number,
	opts?: PoolClientOpts & { roll?: boolean; timeoutS?: number },
): Promise<{ status: string; gpu: number; generation?: number; rolled?: number[]; failed?: Record<string, string>; elapsed_s?: number; pool?: PoolEntry }> {
	return poolRequest("POST", "/v1/pool/promote", opts ?? {}, {
		gpu,
		...(opts?.model ? { model: opts.model } : {}),
		...(opts?.roll ? { roll: true } : {}),
		...(opts?.timeoutS !== undefined ? { timeout_s: opts.timeoutS } : {}),
	});
}

/** The canary GPU for a rolling swap. A preferred GPU is honored when it exists and the pool
 *  still has at least two active replicas to roll; otherwise the highest active GPU index is
 *  the canary, so the busiest card is the one that carries the new pack first. */
export function pickCanaryGpu(pool: PoolEntry, preferredGpu?: number): number {
	const active = pool.replicas.filter((r) => r.state === "active");
	if (preferredGpu !== undefined) {
		if (!pool.replicas.some((r) => r.gpu === preferredGpu)) {
			throw new Error(`canary GPU ${preferredGpu} is not in the pool (replicas: ${pool.replicas.map((r) => r.gpu).join(", ") || "none"})`);
		}
		if (active.length < 2) {
			throw new Error(`pool ${pool.model} has ${active.length} active replica(s); a rolling swap needs at least 2 so the canary is never the whole pool`);
		}
		return preferredGpu;
	}
	if (active.length < 2) {
		throw new Error(`pool ${pool.model} has ${active.length} active replica(s); a rolling swap needs at least 2 so the canary is never the whole pool`);
}
	return Math.max(...active.map((r) => r.gpu));
}

/** The pack's basename: the name an operator reads. Handles POSIX `/` and Windows `\`. */
export function packName(p: string): string {
	return p.split(/[/\\]/).pop() || p;
}

/**
 * The rolling swap: inspect, detach the canary, stage the new pack on it, promote with a
 * roll. A staging failure rolls the canary back onto the previous pack before returning, so
 * the pool is never left half-swapped. Only the inspect precheck throws; every later failure
 * is a structured `RollingSwapResult` with `ok: false`.
 */
export async function rollingSwap(pack: string, opts?: RollingSwapOpts): Promise<RollingSwapResult> {
	const started = Date.now();
	const phaseElapsedS: Partial<Record<RollingSwapPhase, number>> = {};
	const phase = (name: RollingSwapPhase, detail: string): void => {
		opts?.onPhase?.(name, detail);
	};
	const mark = (name: RollingSwapPhase): void => {
		phaseElapsedS[name] = Number(((Date.now() - started) / 1000).toFixed(1));
	};

	// INSPECT: the pool census and the canary pick. A failure here is the only throw.
	phase("inspect", `reading the pool for ${packName(pack)}`);
	const snap = await getPool(opts);
	const entry = opts?.model ? snap.pools.find((p) => p.model === opts.model) : snap.pools[0];
	if (!entry) {
		throw new Error(opts?.model ? `pool ${opts.model} is not in the census` : "the pool census is empty; nothing to roll");
	}
	const canaryGpu = pickCanaryGpu(entry, opts?.canaryGpu);
	const previousPack = entry.pack;
	const fromGeneration = entry.generation;
	mark("inspect");

	// DETACH: pull the canary out so the new pack can stage on a quiet card.
	phase("detach", `detaching GPU ${canaryGpu}`);
	const detached = await detachGpu(canaryGpu, { ...opts, wait: true });
	if (detached.status === "draining") {
		// The engine answered 202: the drain is still running. Poll the census until the
		// canary leaves the active set, bounded by the operation's own timeout.
		const deadline = Date.now() + (Math.max(opts?.timeoutS ?? 60, 60) + 15) * 1000;
		while (Date.now() < deadline) {
			const { promise, resolve } = Promise.withResolvers<void>();
			setTimeout(resolve, 1000);
			await promise;
			const again = await getPool(opts);
			const rep = again.pools.find((p) => p.model === entry.model)?.replicas.find((r) => r.gpu === canaryGpu);
			if (!rep || rep.state !== "active") break;
		}
	}
	mark("detach");

	// STAGE: load the new pack on the canary without promoting it.
	phase("stage", `staging ${packName(pack)} on GPU ${canaryGpu}`);
	try {
		await attachGpu(canaryGpu, { ...opts, pack, stage: true });
	} catch (e) {
		// ROLLBACK: put the canary back on the pack it was serving, then report the failure.
		phase("rollback", `staging failed (${e instanceof Error ? e.message : String(e)}); rolling GPU ${canaryGpu} back to ${packName(previousPack)}`);
		let rolledBack = false;
		try {
			await attachGpu(canaryGpu, { ...opts, pack: previousPack, stage: false });
			rolledBack = true;
		} catch {
			rolledBack = false;
		}
		mark("rollback");
		return {
			ok: false,
			canaryGpu,
			previousPack,
			nextPack: pack,
			fromGeneration,
			toGeneration: fromGeneration,
			rolled: [],
			failed: {},
			rolledBack,
			elapsedS: Number(((Date.now() - started) / 1000).toFixed(1)),
			phaseElapsedS,
			error: `stage failed: ${e instanceof Error ? e.message : String(e)}${rolledBack ? "" : "; rollback also failed"}`,
		};
	}
	mark("stage");

	// PROMOTE: promote the canary and roll the rest of the pool onto the new pack.
	phase("promote", `promoting GPU ${canaryGpu} and rolling the pool onto ${packName(pack)}`);
	const promoted = await promoteGpu(canaryGpu, { ...opts, roll: true });
	mark("promote");
	const toGeneration = promoted.generation ?? promoted.pool?.generation ?? fromGeneration;
	return {
		ok: true,
		canaryGpu,
		previousPack,
		nextPack: pack,
		fromGeneration,
		toGeneration,
		rolled: promoted.rolled ?? [],
		failed: promoted.failed ?? {},
		rolledBack: false,
		elapsedS: Number(((Date.now() - started) / 1000).toFixed(1)),
		phaseElapsedS,
		...(promoted.pool ? { pool: promoted.pool } : {}),
	};
}

/** One concise line per replica: GPU, state, generation, slots, in-flight, and the pack's
 *  basename. The pack is a path on the engine; the basename is the name an operator reads. */
export function formatPoolLines(snapshot: PoolSnapshot): string[] {
	const lines: string[] = [];
	for (const pool of snapshot.pools) {
		for (const r of pool.replicas) {
			const packBasename = r.pack ? packName(r.pack) : "none";
			lines.push(`GPU ${r.gpu} · ${r.state} · gen ${r.generation} · slots ${r.slots} · in_flight ${r.in_flight} · ${packBasename}`);
		}
	}
	return lines;
}