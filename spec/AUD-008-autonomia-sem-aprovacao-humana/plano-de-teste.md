# Plano de Testes — AUD-008
| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | sem autonomy.enabled -> --auto recusado | triste | `unit:scripts/check-autonomy.mjs` |
| CT-002 | autonomy.enabled -> spec approve --auto (sem TTY) | feliz | `unit:scripts/check-autonomy.mjs` |
| CT-003 | applyAutoApproval grava origem auto + sha | feliz | `unit:scripts/check-autonomy.mjs` |
| CT-004 | mutacao: sem flag/sem config continua bloqueado | triste | `unit:scripts/check-autonomy.mjs` |
