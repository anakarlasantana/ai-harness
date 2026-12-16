# Design — AUD-003

- `registerSpecCommand` passa a devolver o comando `spec`.
- `command-registry.ts`: `hSpec` (task `spec-<id>`) chama `runStage({stage:'spec'})`.
- `spec draft <id> [instrucao]` registrado com `addCommon`.
- `runStage` ja faz `runFanOut` com `STAGE_CONFIG.spec.specialists` (3).
