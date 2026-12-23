# Repository Guidelines

## Main Objective & Standing Standards

**Main Objective:** An OMP extension that coordinates planning, coding, and verification across model lanes on a local basalt router, with lane control owned through the fade-supervisor daemon. `/orchestrate` runs the phase contract; `/plan` is a separate handler. Flag off-objective requests before writing code.

**Language & Pinning:** TypeScript/ESM is the required exception — the OMP extension host loads `src/*.ts` directly and the bundle is esbuild output. Standalone daemons belong in Go/Rust (see `fade-supervisor`), not here. Node.js >= 22 (`engines` in package.json, CI pins node-version 22). Lead with latest packages; every pin needs a documented technical reason.

**Standing Rules** (full list: `/home/rwest/projects/AGENTS.md`):

- Read all relevant code; clean, compact, non-redundant code is king.
- Latest drivers/runtimes/packages/pip by default; pins require a documented technical reason.
- Always fan out agents for independent slices (check `qwen_pool_status` first, max 4 workers/GPU replica); verification at minimum, intake expected.
- 6-way parallel optimization pass per coding task; adopt only measured green wins.
- Fast box — never be lazy or cut corners.
- Empirical evidence only — zero assumptions.
- Lead with Go/Rust; Python for training only.
- Training artifact hygiene — delete unhelpful intermediates.
- Assume `/home/rwest/scratch` is erased nightly; never use `/tmp` or repo `.scratch/`.
- Flag off-objective requests before coding.
- Before changing dirty/unpushed repos, offer cleanup/commit/push first.
- Prove running/live service parity, not unit tests alone (or state service not reloaded).
- Zero build/cache/tool garbage in git; run Python `-B`.
- Honest gates only — no `#[allow]`, no weakened thresholds, no fabricated passes.
- Verify live post-conditions (remote SHA, test count, health endpoints); never trust exit 0 alone.
- Root-cause over band-aids; delete dead code once zero consumers are proven.
- Check GPU/pool occupancy before heavy jobs.
- Three-strikes stop rule — stop and report verbatim errors on 3rd identical failure.
- Non-redundant AGENTS.md pointing to `/home/rwest/projects/AGENTS.md`.
- **No black boxes — mandatory streaming traces:** Never run long-running or child processes without live frontend logging or streaming traces (stdout/stderr line streaming, SSE/UI trace panes, or live event files); waiting blindly for silent/broken code to time out is 100% not permitted (canonical rule: /home/rwest/projects/AGENTS.md #21).

## Empirical Layout & Verification Commands

Verified from `package.json`, `README.md`, `build.sh`, `tsconfig.json`, `.github/workflows/ci.yml` (2026-12-16). No Makefile; npm scripts are the only entry points.

```bash
npm ci                 # install from package-lock.json
npm run build          # esbuild -> dist/index.js (committed bundle; CI proves it non-empty)
npm run typecheck      # tsc -p tsconfig.json (strict, noEmit)
npm run lint           # typecheck + markdownlint over **/*.md
npm test               # test/build.mjs into .test-build/, then node --test test/*.test.mjs
npm run test:gate      # host-less gate rig: phase protocol, pre-swap gate, desk, churn, Frontier
node test/load_hostile.mjs
FADE_ORCHESTRATE_LIVE_SMOKE=1 npm run test:rpc   # host-only: needs omp CLI, tmux, provider
npm run test:pty       # host-only: real terminal rig
```

CI additionally runs a provenance sweep (no internal ticket ids, dated diaries, `file:line` pointers, or private repo paths in shipped text) and `git diff --exit-code -- dist/index.js` after `npm run build` — a bundle edit without a rebuild fails CI.

Key invariants to preserve:

- One load site: the lane swap is issued in `agent_end` only; never mid-turn.
- `dist/index.js` is generated — rebuild with `npm run build`, never hand-edit.
- Unit tests and rigs import the bundle `test/build.mjs` writes into `.test-build/`, not `dist/`.
- The status line ships on the top widget (`TOP_WIDGET_KEY`); every `setStatus` call sits behind a surface guard.
- Run root = git working tree; every git reader is gated on a `rev-parse --git-dir` probe.

## Documentation

- [Configuration](docs/CONFIGURATION.md) — environment variables and defaults.
- [Architecture](docs/ARCHITECTURE.md) — phases, lane ownership, verification.
- [Interface](docs/OVERLAY.md), [Delegation](docs/DELEGATION.md), [Development](docs/DEVELOPMENT.md), [Operations](docs/OPERATIONS.md).
- [Dynamic GPU Pool](docs/DYNAMIC_GPU_POOL.md) — live per-GPU detach/attach and zero-downtime rolling updates.
