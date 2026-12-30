# PHASE-03 U1 — TaskGraph e transições

## Entregue
- `src/runtime/TaskGraph.ts`: `TaskState` (11 estados), `TaskNode`, `TaskGraphModel`,
  `VALID_TRANSITIONS` (spec 3.4), `InvalidTransitionError`, `TaskGraph` (constructor
  reprova ciclo e dependência inexistente), `refreshReady()` (pending→ready quando
  todas as dependências estão `done`/`integrated`), `transition(id, to)`.
- `scripts/check-task-graph.mjs` (8 ok) ligado ao `check:all`.

## Casos
- RUN-03: transição inválida lança `InvalidTransitionError` e NÃO grava (estado
  continua `pending`).
- P-03: B não fica `ready` enquanto A não está satisfeita.
- Ciclo de dependência reprova na construção; dependência inexistente reprova.
