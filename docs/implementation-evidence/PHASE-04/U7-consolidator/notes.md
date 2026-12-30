# PHASE-04 U7 — Consolidator (relatório estruturado)

## Entregue
- `src/agents/Consolidator.ts`: `consolidate(traceId, tasks, opts)` — relatório por
  tarefa (critério → evidência → arquivos → agente → modelo); o texto livre dos
  especialistas vai como ANEXO dentro do envelope DADO; `allFinal` só com todas
  as tarefas finais em `done`/`integrated` (SUP-11).
- `scripts/check-consolidator.mjs` (7 ok) ligado ao `check:all`.

## Casos
SUP-10 (estruturado, não concatenação; anexo em DADO), SUP-11 (conclusão exige
allFinal).
