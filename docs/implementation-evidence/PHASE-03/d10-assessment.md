# D10 — Reavaliação do LangGraph depois da PHASE-03

> Critérios objetivos da validação (`ARCHITECTURE_DECISIONS_VALIDATION.md`, D10).
> A decisão é **humana** e não introduz dependência nesta fase.

## Valores medidos

| # | Critério | Medido | Vale? |
|---|---|---|---|
| 1 | Código próprio de grafo, checkpoint e retomada > ~1.500 linhas (sem testes) | **679 linhas** (`src/runtime/*.ts`: TaskGraph 182, TaskRunner 124, VerificationEngine 112, WorkspaceManager 84, CheckpointManager 67, TaskStore 64, PlanToGraph 46) | **Não** |
| 2 | Necessidade de subgrafo, time-travel ou edição de estado em execução | Não surgiu nesta fase: o grafo é linear (sequencial), sem replanejamento (o replanejamento é Fase 4) | **Não** |
| 3 | > 3 defeitos de concorrência ou retomada em produção em 60 dias | Não há 60 dias de produção ainda; defeitos encontrados nos testes desta fase: **0 de concorrência** (1 correção de vazamento no timeout do MCP, já na PHASE-02). O check `check-task-store` fixa a atomicidade | **Não** (não mensurável — registrar como "não medido") |
| 4 | LangGraph JS compatível com o zod em uso e sem `@langchain/core` nos provedores | **NÃO VERIFICADO** (não consultado na documentação nesta rodada) | **Não** (não medido) |
| 5 | Protótipo do cenário S3 com mesma latência e menos código | **não medido** (protótipo não obrigatório) | **Não** |

## Resultado

Critérios que valem: **0** (de 5). A regra é adotar se **≥3** valerem.

**Recomendação: NÃO adotar o LangGraph.** O código próprio (679 linhas) está bem abaixo
limite, o grafo é linear e não há indício de que o framework reduza código.

## Observações
- Critérios 3, 4 e 5 não foram medidos (sem produção de 60 dias; documentação do
  LangGraph não consultada; protótipo S3 opcional). Registrar como "não medido".
- A decisão final é do responsável.
