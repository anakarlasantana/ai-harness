# Design — AUD-008

- `src/spec/Autonomy.ts`: `loadAutonomy(cwd)` e `autoAllowed(cwd, flag)` (le `.harness/context.json`).
- `src/spec/HumanApproval.ts`: `applyAutoApproval(spec, {motivo})` (origem `auto`, `aprovado_por: harness:auto`).
- `spec-commands.ts`: `--auto` em `ai spec approve`.
- `plan-commands.ts`: `--auto` em `ai plan approve` (usa `recordApproval`, por `harness:auto`).
- `command-registry.ts`: `--auto` em `ai build code` (se gate G1 falhar e `autoAllowed`, `applyAutoApproval` e re-checa).
- `scripts/check-autonomy.mjs`: CA-1..CA-4 + mutacao.
