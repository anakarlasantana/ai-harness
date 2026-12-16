---
id: "AUD-009"
titulo: "Roteamento por tipo de demanda: byDemand aplicado na alocacao (persona mais capacitada)"
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: ALTA
origem: diagnostico (16/12/2026) - allocatedForStage nunca recebe demand; byDemand nao entra no caminho real
estado: skeleton
---

## História

Como mantenedor do harness, quero que a alocacao use o TIPO de demanda (Improvement / User Story /
Ticket / Incident) de `agents.byDemand[tipo][etapa]` para escolher agente/modelo, para que a persona
mais capacitada para aquele tipo assuma a etapa.

## Contexto (medido em 16/12/2026)

- `AgentAllocator.allocate(stage, demand?)` ja implementa `byDemand > byStage`.
- Mas `allocatedForStage(stage, local)` e chamado SEM `demand` em `command-registry.ts:305`
  (`resolveStageModel`) e `:401` (`allocatedForStage`) — e em `CostReport.ts:68`.
- Resultado: `agents.byDemand` do alvo e **decorativo**; o `Ticket`/`Incident` nunca cai em
  `deepseek-3.2` so por ser Ticket, etc.

## Regras de negocio

- RN-1: a demanda (tipo) viaja ate a alocacao: `resolveStageModel`/`allocatedForStage` recebem
  `demand` opcional (lido da spec/briefing quando existir).
- RN-2: `byDemand[tipo][etapa]` vence `byStage[etapa]` (precedencia ja declarada no allocator).
- RN-3: sem tipo declarado, o comportamento atual (byStage) se mantem.
- RN-4: a `alloc` (`ai ops alloc --demand <tipo>`) continua mostrando a fonte `byDemand:<tipo>`.

## Critérios de aceite

- **CA-1** — When `allocatedForStage` recebe `demand: 'Ticket'`, the system shall usar `agents.byDemand.Ticket.<stage>` quando declarado.
  prova: `unit:scripts/check-demand-router.mjs`
- **CA-2** — When a etapa nao tem `byDemand` para o tipo, the system shall cair em `byStage` (comportamento anterior).
  prova: `unit:scripts/check-demand-router.mjs`
- **CA-3** — When `ai build <etapa> --demand <tipo>` roda, the system shall resolver modelo/agente pelo tipo.
  prova: `unit:scripts/check-demand-router.mjs`
- **CA-4** — When o tipo nao e informado, the system shall manter o modelo de `byStage`.
  prova: `unit:scripts/check-demand-router.mjs`

## Não-objetivos

- Criar heuristica de «persona mais capacitada» por area do diff (fica para outro ciclo).
- Mudar `agents.byStage`.

## Histórico

- 2026-12-16: spec criada.
