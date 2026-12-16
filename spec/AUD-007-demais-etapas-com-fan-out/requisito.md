---
id: "AUD-007"
titulo: "Demais etapas (code, debug, design*, simplify, constraints, sync, rework, e2e) com fan-out"
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: ALTA
origem: diagnostico (16/12/2026) - 9 etapas com 0 specialists (serial)
estado: skeleton
---

## História

Como mantenedor do harness, quero que todas as etapas tenham especialistas e fan-out
como a auditoria, para que o julgamento seja multi-perspectiva em todo o ciclo.

## Contexto

- Etapas sem specialists antes: `code`, `debug`, `design`, `design-review`, `design-code`,
  `simplify`, `constraints`, `sync`, `rework`, `e2e`.

## Regras de negócio

- RN-1: cada etapa tem >=1 specialist (definido em STAGE_CONFIG):
  - code: test-engineer, code-reviewer
  - debug: context-gatherer, techlead
  - design: design-reviewer, design-to-code
  - design-review: ui-ux-designer
  - design-code: design-reviewer
  - simplify: code-reviewer
  - constraints: architecture-reviewer, adr-reviewer
  - sync: code-reviewer
  - rework: context-gatherer, code-reviewer
  - e2e: code-reviewer
- RN-2: o CLI faz runFanOut porque `runStage` usa `STAGE_CONFIG[stage].specialists`;
  o agente Kiro delega porque `KiroAgentSync` poe `subagent` + `availableAgents` (AUD-002).

## Critérios de aceite

- **CA-1** — When `STAGE_CONFIG` e inspecionado, the system shall ter >=1 specialist em TODAS as etapas.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-2** — When `ai <etapa>` roda no CLI, the system shall chamar `runFanOut` (nao `run`).
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-3** — When o agente Kiro da etapa e gerado, the system shall ter `subagent` + `availableAgents`.
  prova: `unit:scripts/check-kiro-agents.mjs`

## Não-objetivos

- Mudar a ordem/`waves` do pipeline.

## Histórico

- 2026-12-16: spec criada; especialistas definidos; check-flow-fanout + check-kiro-agents.
