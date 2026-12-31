# Benchmark real 6.4 — classe simples (demanda anonimizada 1d73b0567e9c)

> 2026-12-31T00:59:43.041Z · Cline + deepseek-flash (openai-compatible) · 2 execução(ões) por fluxo.

| Fluxo | Execução | exit | latência (ms) | arquivos no diff | +linhas | -linhas | chamadas | tokens in | tokens out |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| antigo | 1 | 0 | 333676 | 2 | 72 | 6 | 1 | 9315758 | 13544 |
| novo | 1 | 0 | 1153550 | 2 | 72 | 6 | 6 | 51034883 | 75304 |
| antigo | 2 | 0 | 575218 | 2 | 64 | 12 | 1 | 28192152 | 38470 |
| novo | 2 | 0 | 1520715 | 2 | 73 | 7 | 6 | 60998927 | 89941 |

> Tokens: `usage` do Cline no `run_result` (o provedor informa → não estimado); linha `[runner cline] ... in=<N> out=<N>` lida do stdout. Anonimização: só hash com sal local do ID + métricas.

## Leitura (31/12/2026)

- **Demanda:** 71354, classe simples, base `a99163d70` (pai do merge `bf0c2de25`).
  Driver: `scripts/bench-real-64.mjs --base a99163d70 --runs 2`; clona em `/tmp`
  (IN intacto — verificado antes/depois).
- **Equivalência de resultado ✅**: os dois fluxos produzem o mesmo diff —
  run 1: `+72/-6` (2 arquivos) nos dois; run 2: antigo `+64/-12` × novo `+73/-7`.
- **Latência — piora no novo**: 1153 s × 333 s (run 1) e 1520 s × 575 s (run 2)
  (~3,5× mais lento). O novo executa as 5 tarefas do grafo + verificação; o
  antigo faz 1 chamada `ai build code --runner cline`.
- **Tokens — piora no novo**: ~51–61 M in × 9–28 M in (~5×); 6 chamadas × 1.
  `usage` informado pelo provedor (Cline `run_result`) — não estimado.
- **Nenhum erro**: exit 0 nos 4 (antigo × 2, novo × 2).
- **O que NÃO foi medido (limitação explícita)**: classes **média** e **complexa**
  (2 demandas/classe), e o driver ainda não cobre multi-repo (`--repo` único).
  Sem isso, o 6.4 é `parcial` → veredito segue `APROVADA COM RESSALVAS`.
