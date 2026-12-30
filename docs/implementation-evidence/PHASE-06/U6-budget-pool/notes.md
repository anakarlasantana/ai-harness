# PHASE-06 U6 — BudgetGuard aplicado (BUD-02)

## Entregue
- `src/security/BudgetGuard.ts`: `SharedBudgetPool` (orçamento do trace
  compartilhado; `tryRecord` recusa a reserva que ultrapassaria o orçamento) e
  `PooledBudgetGuard` (guard filho preso ao pool).
- `scripts/check-budget-pool.mjs` (9 ok) ligado ao `check:all`.

## BUD-02
Agentes em paralelo gastam do pool do trace: a SOMA não ultrapassa o orçamento
(reserva em excesso recusada); créditos esgotados → `exhausted(credits)`.
