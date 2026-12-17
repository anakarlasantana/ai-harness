# Plano de Testes — MON-003

| ID | Caso | Tipo | Caminho | Requisito | Prova |
| :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | `GET /` traz importmap do three + canvas + tokens exigidos (SQUADS, EventSource, /api/traces, aria-label, hud-*) | interface | feliz | CA-1 | `unit:scripts/check-agent-event.mjs` |
| CT-002 | Three/WebGL/CDN indisponível mantém a visão técnica visível (fallback sem erro) | interface | triste | CA-2 | `unit:scripts/check-agent-event.mjs` |
| CT-003 | Evento `AgentEvent` via SSE posiciona o personagem na sala do squad e aplica a pose da `phase` | interface | feliz | CA-3 | `unit:scripts/check-agent-event.mjs` |
| CT-004 | `handoff` (ou `parentId`) desenha o feixe animado pai→filho | interface | feliz | CA-4 | `unit:scripts/check-agent-event.mjs` |
| CT-005 | `prefers-reduced-motion` desliga o loop de animação e mantém o estado visível | interface | triste | CA-5 | `unit:scripts/check-agent-event.mjs` |
| CT-006 | Alternância 3D ⇄ técnica preserva HUD, feed e SSE | interface | feliz | CA-6 | `unit:scripts/check-agent-event.mjs` |
| CT-007 | Mutação negativa: HTML sem importmap reprova o check; `npm run check` segue verde | contrato | regressao | CA-7 | `unit:scripts/check-agent-event.mjs` |
| CT-008 | Fase `error` pinta a mesa/estado em vermelho e exibe o motivo | interface | triste | CA-3 | `unit:scripts/check-agent-event.mjs` |
| CT-009 | Fallback de SSE cai para polling de `/api/traces` e o 3D continua alimentado | interface | triste | CA-6 | `unit:scripts/check-agent-event.mjs` |
