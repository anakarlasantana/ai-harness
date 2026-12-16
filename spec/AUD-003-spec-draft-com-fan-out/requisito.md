---
id: "AUD-003"
titulo: "Spec draft com fan-out dos especialistas da etapa spec"
tipo: Improvement
persona: Mantenedor do ai-harness / quem cria a spec pelo CLI
prioridade: ALTA
origem: diagnostico (16/12/2026) - ai spec nao tinha comando de modelo; spec nasce no chat Kiro
estado: skeleton
---

## História

Como mantenedor do harness, quero `ai spec draft <id>` (e o fan-out de `spec`) para criar o
requisito pelo modelo com 3 especialistas (context-gatherer, risk-analyst, test-engineer)
em paralelo.

## Contexto

- `ai spec` tem `list`, `new`, `review`, `approve` — nenhum chama modelo.
- `STAGE_CONFIG.spec.specialists` = 3 (context-gatherer, risk-analyst, test-engineer).
- `runStage` ja usa `runFanOut` quando `STAGE_CONFIG[stage].specialists` tem N>=1.

## Regras de negócio

- RN-1: `ai spec draft <id> [instrucao]` chama `runStage({stage:'spec'})`, que faz fan-out.
- RN-2: o especialista usa o modelo proprio de `agents.byStage.spec.specialists[]`.
- RN-3: o comando nao substitui `ai spec new` (skeleton deterministico) — complementa.

## Critérios de aceite

- **CA-1** — When `ai spec draft <id>` e executado, the system shall chamar `runStage` com a etapa `spec` e os 3 especialistas (`runFanOut`).
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-2** — When `ai spec --help` e executado, the system shall listar `draft`.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-3** — Where a etapa `spec` tem 3 specialists, the system shall resolver o modelo proprio de cada um.
  prova: `unit:scripts/check-audit-stage.mjs`

## Não-objetivos

- Mudar `ai spec new/review/approve`.
- Gravar o requisito direto (o modelo devolve o texto; o humano/agente grava).

## Histórico

- 2026-12-16: spec criada; `ai spec draft` implementado em `command-registry.ts`.
