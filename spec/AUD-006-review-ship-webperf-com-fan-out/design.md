# Design — AUD-006

- `STAGE_CONFIG.webperf.specialists = ['agents/techlead/architecture-reviewer.json', 'agents/developer/code-reviewer.json']`.
- CLI: `runStage` ja faz runFanOut (review 2, ship 3, webperf 2).
- Kiro: AGENTES via `KiroAgentSync` (AUD-002) ganham subagent + availableAgents.
