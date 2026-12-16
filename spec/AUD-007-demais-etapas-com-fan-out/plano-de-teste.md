# Plano de Testes — AUD-007
| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | todas as 17 etapas tem specialist | feliz | `unit:scripts/check-flow-fanout.mjs` |
| CT-002 | code (2) tem fan-out paralelo | feliz | `unit:scripts/check-fanout-plan.mjs` |
| CT-003 | debrief (sem specialist) nao tem subagent | triste | `unit:scripts/check-kiro-agents.mjs` |
