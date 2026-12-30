# PHASE-03 U7 — TaskRunner (execução sequencial do grafo)

## Entregue
- `src/runtime/TaskRunner.ts`: executa o grafo SEQUENCIALMENTE (uma tarefa que
  escreve por vez): `refreshReady` → `running` → `runAgent` → `verifying` → `done`
  | `retry` | `blocked`; `needs_input` → `awaiting_human`; cancelamento → `cancelled`.
  O agente é injetado (`runAgent`: Orchestrator.run com ToolExecutor + concessão da
  tarefa); o verificador é o `VerificationEngine`; o checkpoint é o `TaskStore`.
- `scripts/check-task-runner.mjs` (7 ok) ligado ao `check:all`.

## Casos
- P-03: A→B; A falha → B não começa; A `blocked`; B `pending`.
- P-12: `done` não reexecuta.
- `needs_input` → `awaiting_human`; cancelamento → `cancelled`.
