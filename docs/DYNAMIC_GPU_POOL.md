# Dynamic GPU pool and zero-downtime rolling updates

basalt's pool mode (`gpu-mode pool`) turns a multi-GPU serving box into a pool
of individually manageable devices. `fade-orchestrator` pairs with it so a run
keeps serving while one GPU leaves the pool for offline work, a newly built
pack is staged and verified on the freed card, and the remaining GPUs roll onto
it — without restarting the server process or dropping client traffic.

The worked example below is a 2×RTX 5090 box serving `Qwen4-35B-A3B` NVFP4.

## Boundary with fade-orchestrator

The pool lives in basalt's serving router, not in this extension:

- `GET /v1/pool` reports per-GPU state.
- `POST /v1/pool/detach` and `POST /v1/pool/attach` move one GPU in or out of
  the serving pool; completed mutations return `elapsed_s`.
- `POST /v1/pool/promote` activates a staged pack and rolls the remaining GPUs.
- External pack paths are opt-in: `--dynamic-model-dir` and
  `--allow-dynamic-models`.

`fade-orchestrator` keeps routing plan, execute, and review turns against the
stable logical model name. The pool moves underneath it: no server restarts and
no dropped sessions.

## Measured verification: 2×RTX 5090, Qwen4-35B-A3B NVFP4

### Detach and re-attach smoke

GPU 1 drained cleanly — `21578 MiB` used down to `2 MiB` used with `32170 MiB`
free — and held detached for 15 s while GPU 0 handled 3/3 live chat requests
(`HTTP 200`). Re-attach took ~9 s (`21540 MiB` used), after which concurrent
dual-GPU probes both returned `200`.

### Zero-downtime live MoE retraining and rolling swap

GPU 1 detached (`2 MiB` used) while GPU 0 continued serving live requests. The
freed GPU 1 then ran:

1. a 1,560-step dynamic MoE replacement retraining,
2. NVFP4 quantization and repack — `14,155,904` bytes across `8` layers,
   `10,240` ranked rows,
3. 3-gate quality verification on the candidate pack: `prose=3/3`,
   `format=4/4`, `tool=20/20`.

The verified candidate pack attached in `staged` mode on GPU 1
(`generation: 2`), promoted to `active`, and rolled onto GPU 0 (`rolled: [0]`,
`failed: {}`) under continuous live traffic: `98/98` concurrent inference
requests returned `HTTP 200` with `0` errors across the `39s` stage + `12s`
hold + promote + roll window, with the serving process PID unchanged.

## Operational notes

The workflow is four stages:

1. `detach` a GPU out of the serving pool.
2. Run the offline work — retrain and verify — on the freed card.
3. `attach` the candidate with `stage: true`.
4. `promote`; the remaining GPUs roll automatically.

`--dynamic-model-dir` scopes pack loading to approved model directories by
default, so an external pack path is loaded only when the operator names it.
