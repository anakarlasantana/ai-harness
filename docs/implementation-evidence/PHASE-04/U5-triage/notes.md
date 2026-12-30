# PHASE-04 U5 — Triage (determinística, sem LLM)

## Entregue
- `src/agents/Triage.ts`: `triage({prompt, hasApprovedPlan, taskCount, requiresHumanRisk, repoCount})`
  → `trivial` | `normal` | `complex`. Sinais: tamanho do pedido (leitura × escrita),
  plano aprovado, `evaluatePlanRisk` (G2), número de repositórios.
- `scripts/check-triage.mjs` (6 ok): TRI-01 "onde fica X" → trivial; TRI-02 plano
  aprovado 2 tarefas sem risco → normal; TRI-03 migration ou ≥2 repos → complexa.
