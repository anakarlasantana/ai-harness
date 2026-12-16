# Plano de Testes — MON-001

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | fan-out emite `agent.started/iteration/finished` com `agentId`+`parentId` | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-002 | `GET /events` entrega `text/event-stream` e o cliente reflete a fase sem reload | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-003 | SSE cai -> cliente degrada para polling de `/api/traces` | triste | `unit:scripts/check-agent-event.mjs` |
| CT-004 | etapa termina -> janela grava em `windows.json` e `ai ops cost --kiro` atribui a etapa | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-005 | palco desenha fan-out: pai + especialistas em paralelo com handoff | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-006 | agente falha -> `phase=error` com motivo no no | triste | `unit:scripts/check-agent-event.mjs` |
| CT-007 | `prefers-reduced-motion` desliga a animacao de movimento | triste | `unit:scripts/check-agent-event.mjs` |
| CT-008 | regressao: `/api/traces`, `/api/tests` e `npm run check` seguem verdes | regressao | `unit:scripts/check-agent-event.mjs` |
| CT-009 | especialista de fan-out recebe `parentId` do orquestrador (arvore correta) | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-010 | sem fan-out, `parentId` e `null` | triste | `unit:scripts/check-agent-event.mjs` |
| CT-011 | sessao Kiro com `parent_session_id` aparece como subagente filho | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-012 | `events.jsonl` malformado nao quebra o SSE (tolerante) | triste | `unit:scripts/check-agent-event.mjs` |
| CT-013 | `ai ops cost --kiro` deixa de cair tudo em `nao-atribuido` | feliz | `unit:scripts/check-agent-event.mjs` |
| CT-014 | fan-out de 4 especialistas (provider fake, 0 credito) gera a arvore esperada | regressao | `unit:scripts/check-agent-event.mjs` |
