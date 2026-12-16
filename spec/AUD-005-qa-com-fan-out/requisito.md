---
id: "AUD-005"
titulo: "QA com fan-out dos 3 especialistas (QALoop deixa de ser perspectiva unica)"
tipo: Improvement
persona: Mantenedor do ai-harness / -- QA
prioridade: ALTA
origem: diagnostico (16/12/2026) - QALoop chamava orchestrator.run direto (STAGE_CONFIG.qa.specialists=3 ignorado)
estado: skeleton
---

## História

Como mantenedor do harness, quero que o julgamento de `qa` rode os 3 especialistas
(`code-reviewer`, `security-auditor`, `architecture-reviewer`) em paralelo, como na auditoria,
em vez de so o `test-engineer`.

## Contexto

- `STAGE_CONFIG.qa.specialists` = 3.
- `hQa` (QALoop) chamava `orchestrator.run` (perspectiva unica) para QA e para o fix.
- O agente Kiro `harness-qa` ganhou `subagent` via AUD-002.

## Regras de negócio

- RN-1: `hQa` executa `orchestrator.runFanOut(runOpts, qaSpecDefs, sequential)` com os 3
  especialistas (modelo proprio de `agents.byStage.qa.specialists[]`) e registra o relatorio
  no `qaFeedbackHistory`.
- RN-2: o `runFix` do QALoop continua `orchestrator.run` (fix e etapa `code`, serial por natureza).
- RN-3: `ai verify ready` (deterministico) nao muda.

## Critérios de aceite

- **CA-1** — When `ai qa <taskId>` roda, the system shall chamar `runFanOut` com os 3 especialistas de `qa`.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-2** — When `qa` gera o fan-out, the system shall gravar o relatorio consolidado em `qaFeedbackHistory`.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-3** — When o agente Kiro `harness-qa` e gerado, the system shall ter `subagent` e os 3 em `availableAgents`.
  prova: `unit:scripts/check-kiro-agents.mjs`

## Não-objetivos

- Mudar `ai verify ready` (deterministico).
- Mudar o `runFix` (continua `code`).

## Histórico

- 2026-12-16: spec criada; `hQa` agora chama runFanOut.
