# PHASE-04 U2 — AgentManager + BudgetGuard

## Entregue
- `src/agents/AgentManager.ts`: `spawn` nega por capacidade (`CAP-01`), profundidade
  (`DEL-01`), `maxAgents` (`DEL-03`) e orçamento (`BUD-01`); `link`/`cancelTree`
  (`DEL-04`). Limites SÓ da concessão/contrato — env ignorada (`ESC-03`).
- `src/security/BudgetGuard.ts`: orçamento (créditos/tokens/wallMs) — `exhausted()`
  antes da próxima chamada ao provedor; `record()`; `canSpawn()`.
- `scripts/check-agent-manager.mjs` (13 ok) ligado ao `check:all`.

## H7
Os valores de limite nos testes são de FIXTURE enquanto H7 não é respondida
(spec 3.4).
