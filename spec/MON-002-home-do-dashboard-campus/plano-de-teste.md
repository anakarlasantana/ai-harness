# Plano de Testes — MON-002

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | `GET /` devolve o campus (text/html, SQUADS, EventSource) | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-002 | `GET /` nao devolve mais o HTML antigo (`id="tests"`) | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-003 | `GET /campus` segue servindo o campus | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-004 | `GET /api/tests` responde 404 (rota apagada) | triste | `unit:scripts/check-agent-event.mjs` |
| CT-005 | `GET /api/traces/:id` responde 404 (rota apagada) | triste | `unit:scripts/check-agent-event.mjs` |
| CT-006 | `/events`, `/api/events`, `/api/traces` seguem respondendo | regressao | `unit:scripts/check-agent-event.mjs` |
| CT-007 | `npm run check` verde | regressao | `unit:scripts/check-agent-event.mjs` |
