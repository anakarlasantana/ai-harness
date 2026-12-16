---
id: "AUD-010"
titulo: "Persona mais capacitada por area do diff (agents.routing)"
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: nao-objetivo deixado em aberto pela AUD-009 (16/12/2026)
estado: skeleton
---

## História

Como mantenedor do harness, quero que a alocacao escolha a persona pela **area do diff**
(auth, migrations, schema...) usando regras declarativas `agents.routing`, para que a persona
mais capacitada lidere a etapa.

## Contexto

- `AgentAllocator` escolhe por etapa (`byStage`) e tipo de demanda (`byDemand`).
- A area do diff nao pesava: um diff em `src/auth/` e um em `views/` rodavam na mesma persona.
- `task.filesChanged` ja carrega os caminhos tocados.

## Regras de negocio

- RN-1: o alvo declara `agents.routing[]` em `.harness/context.json`:
  `{ match: regex, stage?: etapa, agent, model?, why? }`.
- RN-2: `routePersona(stage, files, rules)` casa `match` sobre cada caminho; devolve
  `{ agent, model, matched, why }` ou `{}` (sem regra → persona da etapa).
- RN-3: regra com `stage` diferente nao e aplicada; regex invalida e ignorada.
- RN-4: a regra vence o modelo da etapa (`routed.model ?? modelBase`) e a persona
  (`routed.agent ?? stagePersona`).

## Critérios de aceite

- **CA-1** — When `routePersona` recebe um diff em `src/auth/` e a regra casa, the system shall devolver agent+model da regra.
  prova: `unit:scripts/check-agent-router.mjs`
- **CA-2** — When nenhuma regra casa, the system shall devolver `{}` (persona da etapa).
  prova: `unit:scripts/check-agent-router.mjs`
- **CA-3** — When a regra tem `stage` diferente, the system shall nao aplicar a regra.
  prova: `unit:scripts/check-agent-router.mjs`
- **CA-4** — If a regex e invalida, then the system shall ignorar a regra e seguir para a proxima.
  prova: `unit:scripts/check-agent-router.mjs`

## Não-objetivos

- Criar regras de routing para o alvo (fica para o `.harness/context.json` do alvo).
- Substituir `byStage`/`byDemand` (o routing e um complemento por area).

## Histórico

- 2026-12-16: spec criada junto com o modulo.
