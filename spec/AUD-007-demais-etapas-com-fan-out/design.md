# Design — AUD-007

`src/context/stages.ts`: adiciona `specialists` em code/debug/design/design-review/
design-code/simplify/constraints/sync/rework/e2e (paths de `templates/kiro-v5/agents/`).
`check-fanout-plan.mjs`: asserta >=1 specialist em TODAS as etapas (o caso serial vira
uma assercao sintetica de `renderFanOutLine` com lista vazia).
`check-flow-fanout.mjs` (novo): todas as etapas tem specialist; CLI chama runFanOut.
`KiroAgentSync` (AUD-002): gera subagent para essas etapas tambem.
