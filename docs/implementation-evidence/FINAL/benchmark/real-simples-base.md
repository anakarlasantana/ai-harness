# Benchmark real 6.4 — classe simples (demanda anonimizada 1d73b0567e9c)

> 2026-12-30T23:47:13.382Z · Cline + deepseek-flash (openai-compatible) · 1 execução(ões) por fluxo.

| Fluxo | Execução | exit | latência (ms) | arquivos no diff | +linhas | -linhas |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| antigo | 1 | 0 | 353438 | 3 | 92 | 15 |
| novo | 1 | 0 | 2148753 | 3 | 133 | 7 |

> Tokens: o `usage` do Cline (inputTokens/outputTokens) está impresso no console do run; o provedor informa → não estimado. Anonimização: só hash com sal local do ID + métricas.

## Contexto e leitura (30/12, 23:47)

- **Demanda:** 71354 (classe simples), base `a99163d70` — o pai do merge
  `bf0c2de25` (`feature/71354` → `develop`), ou seja, o código **antes** da
  implementação (D11 "mesmo commit base").
- **Como:** `node scripts/bench-real-64.mjs --demanda 71354 --repo <sin.frontend>
  --spec-dir <spec> --contract <.harness/context.json> --base a99163d70 --runs 1`.
  O driver clona em `/tmp` e não toca o IN (verificado: `git status` dos 3 repos
  depois == antes: sin.frontend 0 mudanças, sin.sql 0, sin.backend 1 pré-existente;
  branch e HEAD inalterados).
- **antigo** = `ai build code T-1 ... --runner cline` (uma chamada): 353 s,
  3 arquivos, +92/-15.
- **novo** = `ai run start tr-novo-1 71354 --supervisor auto` → `ai run step ...
  --runner cline`: 2149 s (~36 min, 5 tarefas), 3 arquivos, +133/-7.
  `rc=0` nos dois (o timeout de 180 min do driver não foi atingido).
- **O que os números dizem:** o fluxo novo produziu um diff comparável ao antigo
  (3 arquivos; +133/-7 vs +92/-15), mas levou ~6× mais latência (36 min vs 6 min)
  porque executa a **sequência de 5 tarefas** do plano contra **uma** chamada do
  antigo. Sem ganho de latência nesta amostra — o ganho do novo é o grafo
  (dependências, verificação por escopo, retry), não o tempo.
- **Limites da amostra:** 1 demanda (classe simples) × 1 execução por fluxo;
  tokens reais: o `usage` do Cline é lido no `run_result`, mas o driver só
  imprime no console (não foi colhido no relatório); 2 demandas/classe × 2 fluxos
  × 2 execuções ainda não foram feitas.
