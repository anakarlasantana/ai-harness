# PHASE-04 U6 — Supervisor

## Entregue
- `src/agents/Supervisor.ts`: `proposePlan` (valida pelo `TaskGraph`: sem ciclo,
  escopo dentro dos repositórios do alvo, verificador declarado, `covers ⊆`
  critérios), `spawn` (via `AgentManager`, concessão ⊆ pai), `replan` (com tarefa
  `blocked`, limite `maxReplans` → `replan_limit`), `controlCapabilities` (sem
  `write:scope` nem `exec`).
- `TaskGraph.add(node)` (revalida acyclic).
- `scripts/check-supervisor.mjs` (8 ok) ligado ao `check:all`.

## Casos
SUP-02 (plan.propose válido/inválido), SUP-04 (spawn ⊆ pai), REP-01 (replan_limit),
Supervisor sem write/exec.
