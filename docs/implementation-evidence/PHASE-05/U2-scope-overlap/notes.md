# PHASE-05 U2 (Parte 5) — sobreposição de escopo (PAR-01)

## Entregue
- `src/runtime/TaskGraph.ts`: `scopeOverlap(scopes)`, `overlapPairs()` (pares com
  escopo sobreposto e sem dependência explícita), `addImplicitDependency(dep, on)`
  (cria a dependência implícita e revalida o acyclic).
- `scripts/check-scope-overlap.mjs` (8 ok) ligado ao `check:all`.

## PAR-01
Duas tarefas com escopo sobreposto → par detectado → dependência implícita
registrada (ondas separadas).
