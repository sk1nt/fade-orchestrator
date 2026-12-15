# Graph Report - fade-orchestrator  (2026-12-10)

## Corpus Check
- 85 files · ~196,921 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 3 file(s) not represented in the graph (top: (none) 2, .tape 1)

## Summary
- 1315 nodes · 2486 edges · 73 communities (51 shown, 22 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 87 edges (avg confidence: 0.94)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `ff7f0723`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- core.ts
- router.ts
- thinklane.ts
- supervisor.ts
- index.ts
- desk.ts
- package.json
- gate_rig.mjs
- verifier_fitness.mjs
- recording.mjs
- panel.test.mjs
- rpc_rig.mjs
- panel.ts
- panel_data.test.mjs
- pty_rig.mjs
- ref_node_fs
- desk.test.mjs
- fadeOrchestrate
- history.ts
- screendata.ts
- ui.ts
- thinklane_live.mjs
- moe.ts
- ui_status.test.mjs
- runs.ts
- lane_switch_404.test.mjs
- The status line and the Alt+F screen
- ref_node_assert
- livedata.ts
- lane-session.ts
- panelLines
- PanelComponent
- Prompt: switch the pack and the prompt in the same act
- loadLane
- ref_node_test
- moe.test.mjs
- lane.test.mjs
- triage.ts
- docs/README.md
- The feature sweep, ranked
- lane_command.test.mjs
- livedata.test.mjs
- compilerOptions
- Verifier-lane fitness
- CONTRIBUTING.md
- lease_defer_briefing.test.mjs
- taskmoe.test.mjs
- fade-orchestrator
- verify_lease.test.mjs
- build.mjs
- Architecture
- Delegation: the verification desk, and the churn route
- Operations
- Why the thinking lane pins IQ1_M, not IQ2_XXS
- ref_node_child_process
- Briefings
- Frontier live-cycle verification
- Documentation
- build.sh
- mkRun
- loads
- readState
- seedState

## God Nodes (most connected - your core abstractions)
1. `fadeOrchestrate()` - 121 edges
2. `loadLane()` - 27 edges
3. `panelLines()` - 16 edges
4. `scripts` - 13 edges
5. `moveLane()` - 13 edges
6. `ScreenData` - 13 edges
7. `assembleScreen()` - 13 edges
8. `main()` - 12 edges
9. `writeJsonAsync()` - 12 edges
10. `probeLane()` - 11 edges

## Surprising Connections (you probably didn't know these)
- `Session switchover` --references--> `createLaneSession()`  [INFERRED]
  fade-orchestrator/docs/ARCHITECTURE.md → fade-orchestrator/src/lane-session.ts
- `Call sites that must fire both` --references--> `loadLane()`  [INFERRED]
  fade-orchestrator/docs/prompt-fix-lane-switch-404.md → fade-orchestrator/src/router.ts
- `Tests (mandatory)` --references--> `loadLane()`  [INFERRED]
  fade-orchestrator/docs/prompt-fix-lane-switch-404.md → fade-orchestrator/src/router.ts
- `How it works` --references--> `loadLane()`  [INFERRED]
  fade-orchestrator/README.md → fade-orchestrator/src/router.ts
- `The metrics, and the rule about numbers` --references--> `loaded()`  [INFERRED]
  fade-orchestrator/docs/OVERLAY.md → fade-orchestrator/test/lane_session.test.mjs

## Import Cycles
- None detected.

## Communities (73 total, 22 thin omitted)

### Community 0 - "core.ts"
Cohesion: 0.05
Nodes (55): 4. Handover diff preview, adaptiveRounds(), applyDone(), checkParses(), checkpointName(), coalesced, Complexity, diffStat() (+47 more)

### Community 2 - "router.ts"
Cohesion: 0.05
Nodes (52): clearOwnSwap(), ENV_NOTICES, execC, finite(), FLIP_BREAKER_AT, FLIP_MIN_SWAPS, FLIP_WINDOW_MS, flipState (+44 more)

### Community 3 - "thinklane.ts"
Cohesion: 0.08
Nodes (46): 10. The in-process lane call — IMPLEMENTED, advertisedIds(), answered(), cache, completionRequest(), execFileAsync, fieldOf(), LaneSpec (+38 more)

### Community 4 - "supervisor.ts"
Cohesion: 0.07
Nodes (45): supervisorResident, acquireBody(), acquireLease(), asNumber(), asRecord(), asString(), BUILD_DEV, BUILD_PROD (+37 more)

### Community 5 - "index.ts"
Cohesion: 0.07
Nodes (43): Tests, ACTIVE_FILENAME, briefings, DEFAULT_ROUNDS, MAX_ROUNDS, PHASE_FOR_STATE, PhaseLog, VerifyRequest (+35 more)

### Community 6 - "desk.ts"
Cohesion: 0.08
Nodes (39): The claim-time lane guard, and what OWED means, coalesceWrite(), AddressedBatch, asRecord(), attachVerdicts(), awaitVerdict(), BatchReadiness, checkRows() (+31 more)

### Community 7 - "package.json"
Cohesion: 0.05
Nodes (37): description, devDependencies, esbuild, markdownlint-cli, @types/node, typescript, engines, node (+29 more)

### Community 8 - "gate_rig.mjs"
Cohesion: 0.05
Nodes (26): activeTools, checks, commands, ctx, failed, hooks, HOST_TABLE, inputHandlers (+18 more)

### Community 9 - "verifier_fitness.mjs"
Cohesion: 0.14
Nodes (33): allCitedRun(), bKey(), buildFixture(), cause(), chatB(), checkSh(), citedChecks(), cleanup() (+25 more)

### Community 11 - "recording.mjs"
Cohesion: 0.09
Nodes (22): AGENT, landers, launch(), log(), main(), PORT, PRESERVE, ROOT (+14 more)

### Community 12 - "panel.test.mjs"
Cohesion: 0.08
Nodes (7): closeProbe(), component(), data(), FALLBACK_BOX, run(), task(), tui()

### Community 13 - "rpc_rig.mjs"
Cohesion: 0.08
Nodes (22): advanced, checks, child, dump, failed, frames, frameText(), nudgeIdx (+14 more)

### Community 14 - "panel.ts"
Cohesion: 0.11
Nodes (24): 9. The panel's per-run swap total — IMPLEMENTED, ACTION_KEYS, CLOSE_KEYS, KEY_BAR, metricBlock(), OPEN_CHORD, PANEL_FALLBACK_COLUMNS, PANEL_FALLBACK_ROWS (+16 more)

### Community 15 - "panel_data.test.mjs"
Cohesion: 0.08
Nodes (7): liveSnapshot, metrics, names, run(), swapFixture, task(), turnFixture

### Community 16 - "pty_rig.mjs"
Cohesion: 0.14
Nodes (19): agentDir, alive(), checks, failed, kill(), lat(), launch(), pane() (+11 more)

### Community 17 - "ref_node_fs"
Cohesion: 0.11
Nodes (11): LANE_ENV_DEFAULTS, resetLaneEnv(), runDeletes(), SUITE_STATE_DIR, HEALTH, IDLE, RESIDENT, MEASURED_ROW (+3 more)

### Community 18 - "desk.test.mjs"
Cohesion: 0.09
Nodes (3): deskWith(), iso(), T0

### Community 19 - "fadeOrchestrate"
Cohesion: 0.13
Nodes (21): acquireInstanceLock(), applyLaneDeferral(), classifyTurnEnd(), clearLaneDeferral(), holderAlive(), instanceLockDir(), normalizeRun(), pushRejection() (+13 more)

### Community 20 - "history.ts"
Cohesion: 0.12
Nodes (19): 3. Lane residency share from `swap_history`, 7. The ledger's size cap and rotation — IMPLEMENTED, appendSwap(), appendTurn(), HISTORY_FILENAME, HOT_STEADY_TPS, LEDGER_MAX_BYTES_DEFAULT, ledgerMaxBytes() (+11 more)

### Community 21 - "screendata.ts"
Cohesion: 0.18
Nodes (20): 5. Per-run cost rows in `metrics.jsonl`, InstanceLock, RunState, TurnRecord, MetricsSnapshot, assembleScreen(), claimRow(), elapsedSince() (+12 more)

### Community 22 - "ui.ts"
Cohesion: 0.15
Nodes (19): The one status line, nameResidentRow(), account(), chordBytes(), keyLabel(), machine(), modelLabel(), ORCH_STATUS_KEY (+11 more)

### Community 23 - "thinklane_live.mjs"
Cohesion: 0.12
Nodes (4): The metrics, and the rule about numbers, failures, get(), resident()

### Community 24 - "moe.ts"
Cohesion: 0.18
Nodes (19): drafterRow(), engineProof, engineProofCached(), gib(), gpuDevices(), laneMoe, moeBalance, moeBalanceRows() (+11 more)

### Community 25 - "ui_status.test.mjs"
Cohesion: 0.11
Nodes (3): HOST, run(), task()

### Community 26 - "runs.ts"
Cohesion: 0.14
Nodes (16): 8. The shelf of finished runs — IMPLEMENTED, parseJson(), readJsonAsync(), Task, TERMINAL, archiveRun(), listRuns(), runArchivePath() (+8 more)

### Community 27 - "lane_switch_404.test.mjs"
Cohesion: 0.14
Nodes (14): 5. The hermeticity rule this work exposed, built, land(), quietModels(), readJson(), router, routerBuilt, sleep() (+6 more)

### Community 28 - "The status line and the Alt+F screen"
Cohesion: 0.16
Nodes (15): Keys, Proof surface, Redaction, The panel's key: `alt+f` at the raw-input layer, the fallback, the escape encodings, The pre-swap gate runs off the event loop, The screen, The status line and the Alt+F screen, 2. Symptom: Alt+F overlay freezes the harness; hard kill required (+7 more)

### Community 29 - "ref_node_assert"
Cohesion: 0.14
Nodes (6): ../.test-build/router.mjs?case=preflight, detail, HEALTH, HOSTILE, server, resident

### Community 30 - "livedata.ts"
Cohesion: 0.19
Nodes (16): writeJsonAsync(), coldHot(), fetchJson(), fetchMetrics(), fetchTurnMetrics(), laneBestRate(), METRICS_FILENAME, MetricsRequest (+8 more)

### Community 31 - "lane-session.ts"
Cohesion: 0.15
Nodes (15): 3. The same wrapper, in orchestration: the switch's holding page, Context, createLaneSession(), globals, Host, key, Model, MUTATING_TOOLS (+7 more)

### Community 32 - "panelLines"
Cohesion: 0.30
Nodes (14): arr(), fit(), headerBlock(), keyBarLines(), label(), metricLines(), openPanel(), pad() (+6 more)

### Community 33 - "PanelComponent"
Cohesion: 0.20
Nodes (8): 1. The crash: `extension render failed: undefined is not an object (evaluating 'this.tui.terminal.rows')`, 2. The wrapper: `terminalSize` is the ONE terminal read, 4. Proved by, 6. Round-1 findings: the equal-length tool policy, and the stale-bundle trap, The overlay survives the loading phase, and the switch owns its holding page, PanelComponent, PanelTui, terminalSize()

### Community 34 - "Prompt: switch the pack and the prompt in the same act"
Cohesion: 0.14
Nodes (14): 1. Same act: switch the pack and the prompt (do not wait to *issue*), 2. Hold the completion like Basalt (the client waits; nothing times out), Call sites that must fire both, Done when, Live session after the tests, Prompt: switch the pack and the prompt in the same act, Report back, Tests (mandatory) (+6 more)

### Community 35 - "loadLane"
Cohesion: 0.21
Nodes (15): 1. Symptom: `/orchestrate` never calls `deepseek` or `hy4-flash`, Required behavior, Root cause A — think lane collapsed onto the coder pack, Root cause B — start does not prove the guest id the way `/lane` does, Tests and docs, flipBreaker(), flipGuarded(), flipNote() (+7 more)

### Community 40 - "triage.ts"
Cohesion: 0.21
Nodes (10): decodeAnswer(), GateRow, gateTriage(), TRIAGE_BIN, TRIAGE_TIMEOUT_MS, TriageDeps, triageEnabled(), triageLine() (+2 more)

### Community 42 - "The feature sweep, ranked"
Cohesion: 0.18
Nodes (9): 1. `/orchestrate gate` — price the tree without paying a lane load, 2. Per-check timing inside `GateResult`, 6. Per-run swap attribution — IMPLEMENTED, The feature sweep, ranked, GateResult, SwapRow, actVerify(), SwapWatchHandle (+1 more)

### Community 46 - "compilerOptions"
Cohesion: 0.18
Nodes (10): compilerOptions, allowImportingTsExtensions, lib, module, moduleResolution, noEmit, skipLibCheck, strict (+2 more)

### Community 48 - "Verifier-lane fitness"
Cohesion: 0.22
Nodes (8): Appendix: the executor-B path is proven against a stub, not measured against the lane, Executor availability, stated honestly, Measured, Per-slice detail, Verifier-lane fitness, The churn route, isRouterModel(), verifierAgentMd()

### Community 49 - "CONTRIBUTING.md"
Cohesion: 0.22
Nodes (7): Contributing, Documentation, Repository layout, Verification, Build and checks, Development, Record a demo

### Community 50 - "lease_defer_briefing.test.mjs"
Cohesion: 0.31
Nodes (5): daemonStub(), grantBody, plane(), rig(), routerStub()

### Community 54 - "fade-orchestrator"
Cohesion: 0.25
Nodes (8): Documentation, fade-orchestrator, How it works, Install, Layout, License, Requirements, Use

### Community 55 - "verify_lease.test.mjs"
Cohesion: 0.29
Nodes (4): HEALTH, IDLE, listenProbed(), routerStub()

### Community 56 - "build.mjs"
Cohesion: 0.32
Nodes (6): buildTestBundle(), esbuild(), LINK, prune(), ROOT, STAMPS

### Community 58 - "Architecture"
Cohesion: 0.29
Nodes (7): Architecture, Lane ownership and readiness, Phase workflow, Session switchover, Source map, State and measurements, Verification and delegation

### Community 59 - "Delegation: the verification desk, and the churn route"
Cohesion: 0.29
Nodes (7): Delegation: the verification desk, and the churn route, Refusals, deliberate, The batch, not the arrival, The desk, The split, The worker's `tools:` line is the registration, What proves it

### Community 60 - "Operations"
Cohesion: 0.29
Nodes (7): Commands, Expert-placement profiles, In-process thinking, Operations, Persistence and handover, Verification desk, Workflow ownership

### Community 61 - "Why the thinking lane pins IQ1_M, not IQ2_XXS"
Cohesion: 0.33
Nodes (6): Accuracy: IQ2 ahead on KL/top-1, IQ1 ahead on PPL; the spot check separates neither, IQ2_XXS spills experts and loses ~2.8× decode, Outcome on the reference host, Reproduce it (any basalt router), The rule the plugin encodes, Why the thinking lane pins IQ1_M, not IQ2_XXS

### Community 62 - "ref_node_child_process"
Cohesion: 0.47
Nodes (4): commitAll(), gitAt(), initRepo(), stripSessionEnv()

### Community 63 - "Briefings"
Cohesion: 0.40
Nodes (5): Anchors, Briefings, Stable prefix, Structure, The eight briefings

### Community 64 - "Frontier live-cycle verification"
Cohesion: 0.40
Nodes (4): Frontier live-cycle verification, Gate, What was measured, live, Why the full cycle is safe to run here

### Community 65 - "Documentation"
Cohesion: 0.67
Nodes (3): Design and evidence, Documentation, Guides

## Knowledge Gaps
- **325 isolated node(s):** `T0`, `SLICES`, `FILES`, `RUBRIC`, `PROTOCOL_B` (+320 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 661 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **22 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `loadLane()` connect `loadLane` to `core.ts`, `Prompt: switch the pack and the prompt in the same act`, `router.ts`, `supervisor.ts`, `index.ts`, `fadeOrchestrate`, `fade-orchestrator`, `lane-session.ts`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Why does `@mariozechner/pi-coding-agent` connect `package.json` to `index.ts`, `panel.ts`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Why does `typebox` connect `package.json` to `index.ts`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **What connects `T0`, `SLICES`, `FILES` to the rest of the system?**
  _325 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `core.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05129561078794289 - nodes in this community are weakly interconnected._
- **Should `core.test.mjs` be split into smaller, more focused modules?**
  _Cohesion score 0.037037037037037035 - nodes in this community are weakly interconnected._
- **Should `router.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0517120894479385 - nodes in this community are weakly interconnected._