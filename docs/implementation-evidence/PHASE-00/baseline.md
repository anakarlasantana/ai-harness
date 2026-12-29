# Linha de base — PHASE 00 (sintética, S1–S6)

- Gerado em: 2026-12-29T18:55:33.928Z
- Execuções por cenário: 5

## Cenários (mediana / p90)

| Cenário | Descrição | Tempo mediana (ms) | Tempo p90 (ms) | Chamadas ao modelo (mediana) | Agentes |
| :--- | :--- | ---: | ---: | ---: | ---: |
| S1 | pergunta onde fica X / ajuste de 1 arquivo | 167 | 195 | 3 | 1 |
| S2 | spec com 2 tarefas sequenciais (codigo e teste) | 157 | 163 | 3 | 1 |
| S3 | 5 tarefas, 2 independentes (front e back) | 162 | 163 | 3 | 1 |
| S4 | cadeia A->B->C e D independente | 158 | 173 | 3 | 1 |
| S5 | tarefa que le card e cria comentario (MCP) | 105 | 142 | 3 | 1 |
| S6 | tarefa B falha 2 vezes e replaneja | 98 | 101 | 3 | 1 |

## Estado do ambiente

- `npm audit --omit=dev`: total=4, low=1, moderate=0, high=2, critical=1
- Dependências diretas: @modelcontextprotocol/sdk, @types/node, c8, commander, dotenv, openai, tsx, typescript, yaml, zod

## Demandas reais (H9)

- **PENDENTE** — depende da decisão H9 (lista de demandas reais + anonimização). Adiada para a FINAL-VALIDATION.

