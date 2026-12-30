# PHASE-04 U3 — runtimes de agente

## Entregue
- `src/agents/runtimes/Runtime.ts`: contrato `AgentRuntime` (`in-process` |
  `isolated` | `cli-agent`) + `AgentTaskRequest`.
- `InProcessRuntime`: envolve o `Orchestrator.run` (mesmo processo).
- `IsolatedRuntime`: processo Node no sandbox.
- `CliAgentRuntime`: CONDICIONAL ao T-SBX-03 — registrado como NÃO ENTREGUE com o
  motivo (spec 3.7 critério 8).
- `scripts/check-agent-runtimes.mjs` (6 ok) ligado ao `check:all`.
