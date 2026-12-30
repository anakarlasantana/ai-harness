# Benchmark paralelo — PHASE-05-06 (sintético)

Runs por cenário: 3. Latência fictícia por tarefa: 5 ms. **Tokens: sintéticos (fake) — não medir custo real.**

| Cenário | Descrição | seq mediana (ms) | par mediana (ms) | seq p90 | par p90 | Δ (seq−par) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| S1 | 1 tarefa (pergunta/ajuste) | 14 | 12 | 15 | 13 | 2 |
| S2 | 2 tarefas em sequência | 27 | 37 | 37 | 41 | -10 |
| S3 | 5 tarefas, 2 independentes | 75 | 53 | 80 | 60 | 22 |
| S4 | cadeia A->B->C e D independente | 60 | 43 | 75 | 55 | 17 |
| S5 | 1 tarefa com ferramenta (MCP) | 14 | 13 | 18 | 18 | 1 |
| S6 | tarefa que falha e é retentada | 38 | 39 | 42 | 42 | -1 |

> Números sintéticos (fixture). O benchmark real (S1–S6 da PHASE-00) é o `scripts/bench-harness.mjs`.
