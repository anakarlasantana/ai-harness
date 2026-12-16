---
id: "AUD-004"
titulo: "Plan draft com fan-out (estimation-analyst) pela mesma esteira de runStage"
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: diagnostico (16/12/2026) - `ai plan draft` ja usa runStage('plan') com 1 specialist
estado: skeleton
---

## História

Como mantenedor do harness, quero que `ai plan draft` use o fan-out de `plan`
(`estimation-analyst`) e que o agente Kiro de `plan` tbm possa delegar (AUD-002).

## Contexto

- `ai plan draft` ja chama `hPlan` -> `runStage('plan')`; `STAGE_CONFIG.plan.specialists` = 1.
- O agente Kiro `harness-plan` ganhou `subagent` via AUD-002.

## Regras de negócio

- RN-1: `ai plan draft` mantem a esteira `runStage('plan')` com o `estimation-analyst` em paralelo.
- RN-2: o agente Kiro `harness-plan` delega ao `estimation-analyst` quando esta no chat.

## Critérios de aceite

- **CA-1** — When `ai plan draft <id>` e executado, the system shall chamar `runStage` com a etapa `plan` e o specialist `estimation-analyst`.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-2** — When `ai plan --help` e executado, the system shall listar `draft`.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-3** — When o agente Kiro `harness-plan` e gerado, the system shall ter `subagent` + `availableAgents` com `estimation-analyst`.
  prova: `unit:scripts/check-kiro-agents.mjs`

## Não-objetivos

- Mudar `ai plan create/verify/approve`.

## Histórico

- 2026-12-16: spec criada; comportamento ja existia via runStage+fanOut (coberto pelo check).
