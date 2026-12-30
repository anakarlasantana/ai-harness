# PHASE-04 U9 — plano do chat (capacidades → tools)

## Entregue
- `src/agents/AgentRegistry.ts`: `toolsForCapabilities(caps)` — `read` sempre; `shell`
  só com `exec:*`; `subagent` só com `delegate`.
- `KiroAgentSync.specialistFiles`: as tools do especialista saem do registro
  (manifestos + capacidades). O `SEM_SHELL` (H10: adr-reviewer, architecture-reviewer,
  estimation-analyst, risk-analyst, context-gatherer) continua sem shell; os demais
  especialistas mantêm `shell` (exec:declared) e ganham `subagent` só com `delegate`.
- `check-kiro-agents` verde (U9 preservado: test-engineer mantém shell; MCP do
  fan-out inalterado).
