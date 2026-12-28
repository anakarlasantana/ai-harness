# Desenho — OFF-003

## Onde vive

| Camada | Arquivo | Papel |
| :--- | :--- | :--- |
| spec new | `src/cli/spec-commands.ts` | `--card <n>`: anexa briefing do card + lições + baseline ao `requisito.md` (0 crédito) |
| banner | `src/spec/DemandBriefing.ts` | o excerto do card (tipo, filhas→repo, critérios, prova) — já existente |
| spec draft | `src/cli/command-registry.ts` (`hSpec`/`runStage`) | contexto comum (briefing+mapa+grafo+lições+baseline) para primário e especialistas; grava `## Abordagem` + CA candidatos |
| plan draft | `src/cli/command-registry.ts` (`hPlan`) | usa a `## Abordagem`; fan-out do `plan` (inclui `estimation-analyst`) |
| prompt | `src/context/KiroAgentSync.ts`, `src/context/ClineAgentSync.ts` | regra "pedido novo" no prompt dos orquestradores |
| testes | `scripts/check-spec-draft.mjs` (novo), `scripts/check-plan-draft.mjs` | CA-1..CA-5 com mutação |
| docs | `docs/hooks-de-sessao.md`/`docs/arquitetura.md`/`docs/glossario.md` | a fase documentada |

## Fluxo (a spec continua sendo o planejamento)

```
pedido/card
  ai ops demand briefing <card>       (0 crédito)
  ai spec new <ID> "<t>" --card <n>   (requisito skeleton + briefing/lições/baseline + plano vazio)
  ai spec draft <ID>                  (fan-out paralelo: context-gatherer ∥ risk-analyst ∥ test-engineer)
     → requisito.md com CA candidatos + ## Abordagem
  ai spec review <ID>                 (DoR; cobra prova:)
  ← chat interage; humano confirma
  ai spec approve <ID>                (TTY, gate único)
  ai plan draft <ID>                  (usa ## Abordagem; fan-out do plan c/ estimation-analyst)
  ai plan verify/approve
```

## Fronteira

- `## Abordagem` e CA candidatos **vivem no `requisito.md`** (sem arquivo novo).
- A interação é do chat; `spec draft` não pergunta; `spec approve` continua TTY.
- Especialistas/modelos/regras vêm do `.harness/context.json` do alvo (genérico).
- O fan-out usa o `Orchestrator.runFanOut` (semáforo `HARNESS_FANOUT_MAX`, falha isolada).
