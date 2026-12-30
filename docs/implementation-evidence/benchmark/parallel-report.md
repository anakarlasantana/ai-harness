# Benchmark paralelo — PHASE-05-06 (sintético)

Runs por cenário: 5. Latência fictícia por tarefa: 5 ms. **Tokens: sintéticos (fake) — não medir custo real.**

| Cenário | Descrição | baseline PHASE-00 (ms) | Fase 4 seq (ms) | Fase 5-6 par (ms) | seq p90 | par p90 | Δ (seq−par) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| S1 | 1 tarefa (pergunta/ajuste) | 167 | 13 | 13 | 17 | 14 | 0 |
| S2 | 2 tarefas em sequência | 157 | 28 | 31 | 39 | 35 | -3 |
| S3 | 5 tarefas, 2 independentes | 162 | 71 | 52 | 90 | 61 | 19 |
| S4 | cadeia A->B->C e D independente | 158 | 67 | 49 | 76 | 55 | 18 |
| S5 | 1 tarefa com ferramenta (MCP) | 105 | 16 | 15 | 22 | 19 | 1 |
| S6 | tarefa que falha e é retentada | 98 | 32 | 34 | 39 | 44 | -2 |

> Números sintéticos (fixture). O benchmark real (S1–S6 da PHASE-00) é o `scripts/bench-harness.mjs`.
