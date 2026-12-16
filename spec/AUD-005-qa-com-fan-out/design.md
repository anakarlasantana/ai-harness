# Design — AUD-005

`src/cli/command-registry.ts`, `hQa`: monta `qaSpecDefs` a partir de `STAGE_CONFIG.qa.specialists`
(e `resolveStageSpecialists('qa')` para o modelo proprio) e chama `orchestrator.runFanOut(...)`;
registra `QA fan-out: <texto>` em `session.memory.appendQaFeedback`.
