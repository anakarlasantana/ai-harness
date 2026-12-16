# Plano de Testes — AUD-010

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | diff em auth casa a regra (agent+model) | feliz | `unit:scripts/check-agent-router.mjs` |
| CT-002 | diff em schema -> techlead | feliz | `unit:scripts/check-agent-router.mjs` |
| CT-003 | sem regra -> persona da etapa | triste | `unit:scripts/check-agent-router.mjs` |
| CT-004 | regra de outro stage nao aplica | triste | `unit:scripts/check-agent-router.mjs` |
| CT-005 | regex invalida e ignorada | triste | `unit:scripts/check-agent-router.mjs` |
