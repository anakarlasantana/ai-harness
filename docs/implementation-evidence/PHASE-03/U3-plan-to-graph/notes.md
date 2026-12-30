# PHASE-03 U3 — PlanToGraph

## Entregue
- `src/runtime/PlanToGraph.ts`: `planToGraph(plano, trace, opts)` usa o
  `parseTaskPlan` (mesma gramática do `plan verify`) — lê `escopo`, `fronteira`,
  `cobre`, `wave`, `depende`, inclusive do checklist do Kiro (`tasks.md`, sem `wave`).
  Deriva `repos` do primeiro segmento do escopo; o verificador é injetável.
- `scripts/check-plan-to-graph.mjs` (7 ok) — RUN-04: fixture `tarefas.md` e `tasks.md`
  geram o grafo esperado.
