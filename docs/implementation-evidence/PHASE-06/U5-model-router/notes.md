# PHASE-06 U5 — ModelRouter

## Entregue
- `src/agents/ModelRouter.ts`: `route({taskId, stage, provider, model, incompleteLessons, budgetRemaining})`
  usa o `AgentAllocator` (byStage/byDemand/trava de julgamento/trava de lição
  incompleta) e preserva o evento `adjusted`; `shouldSwitchModel(errorClass)` —
  só `model_not_found` troca (auth/billing NÃO).
- `scripts/check-model-router.mjs` (6 ok) ligado ao `check:all`.

## Casos
MR-01 (julgamento não desce para fast), MR-02 (model_not_found troca; auth não),
MR-03 (provedor por tarefa), MR-04 (lição incompleta + code não desce).
