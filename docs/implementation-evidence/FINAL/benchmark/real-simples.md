# Benchmark real 6.4 — classe simples (demanda anonimizada 1d73b0567e9c)

> 2026-12-30T22:54:32.169Z · Cline + deepseek-flash (openai-compatible) · 1 execução(ões) por fluxo.

| Fluxo | Execução | exit | latência (ms) | arquivos no diff | +linhas | -linhas |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| antigo | 1 | 0 | 290580 | 0 | 0 | 0 |
| novo | 1 | 1 | 1800404 | 0 | 0 | 0 |

> Tokens: o `usage` do Cline (inputTokens/outputTokens) está impresso no console do run; o provedor informa → não estimado. Anonimização: só hash com sal local do ID + métricas.

## Leitura honesta desta execução (30/12)

- **Demanda escolhida (`71354`) já está implementada** (branch `feature/71354` mergeada
  em `develop`, `bf0c2de25`) — o clone parte de `feature/73700`, que a contém. Por isso
  o `antigo` (uma chamada `ai build code --runner cline`) terminou com **0 arquivo no diff**:
  não havia o que mudar. É um caso "nada a fazer", não mede a capacidade de escrever.
- **O `novo` fez o que devia**: `ai run start --supervisor auto` → 5 tarefas; T-1→T-4
  `completed` com diffs reais do Cline (ex.: T-1 `+16/-5` no
  `CapacitiesWithoutProfileCard.spec.ts`, dentro do escopo). T-5 ainda estava rodando
  quando o **timeout de 30 min do próprio driver** (corrigido para 180 min) encerrou o
  `execFileSync` → `exit 1` e `arquivos=0` (o diff do novo está nas **worktrees**
  do `HARNESS_HOME`, não no clone; o driver passou a somar as worktrees).
- **O que falta para fechar o 6.4**: rodar numa **demanda ainda não implementada**
  (para o `antigo` produzir diff) e com o timeout de 180 min; 2 demandas por classe
  × 2 fluxos × 2 execuções. O driver já está corrigido (`bench-real-64.mjs`).
