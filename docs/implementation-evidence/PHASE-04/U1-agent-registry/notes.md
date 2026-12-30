# PHASE-04 U1 — AgentSpec e AgentRegistry

## Entregue
- `src/agents/AgentSpec.ts`: `Capability` (`read:repo`, `write:scope`, `delegate`,
  `tool:<id>`, `exec:<declared>`), `CostTier`, `AgentSpec`, `Budget`, `AgentGrant`,
  `capabilitiesSubset` (CAP-01).
- `src/agents/AgentRegistry.ts`: `fromManifests(templatesRoot, seeds)` — gera o
  registro dos manifestos `templates/kiro-v5/agents/**` + sementes por etapa (o
  `STAGE_CONFIG` atual) e caracteriza a equivalência; `capabilitiesFromManifest`
  (revisor sem `write:scope`; `delegate` quando o manifesto tem `subagent`).
- `scripts/check-agent-registry.mjs` (7 ok) ligado ao `check:all`.

## Caracterização
O papel principal de cada etapa (pelo `agentPath`) e todos os especialistas do
`STAGE_CONFIG` existem no registro com o mesmo papel e capacidades coerentes.
