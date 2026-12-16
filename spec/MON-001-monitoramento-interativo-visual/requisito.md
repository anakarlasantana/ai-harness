---
id: MON-001
titulo: Monitoramento interativo visual do harness (campus vivo de agentes + HUD de métricas)
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: analise arquitetural do harness (Etapas 1-4, 16/12/2026) - dashboard atual e so polling de
  3s e sem evento por agente
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: t-ana.santana@cni.com.br
aprovado_em: 2026-12-16T21:48:19.848Z
aprovado_sha: 9e192f2639267016bfb517cfb9e980198d9cfc81eee48fb261e4371aab0a6f38
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação)"
aprovado_terminal: "true"
aprovado_origem: git-config
---

## História

Como mantenedor do harness, quero um monitor interativo que mostre os agentes e subagentes
trabalhando em tempo real num campus visual (valor executivo e de produto), com HUD de custo,
tokens e veredito, para acompanhar a execucao sem abrir arquivos e sem gastar credito.

## Contexto (medido em 16/12/2026)

- `Orchestrator.run()` grava `executionTrace` por iteracao (`appendTrace`), sem `agentId`,
  sem `parentId` e sem `phase`; `runFanOut()`/`runSpecialists()` nao emitem nada por especialista
  (so viram `<persona>.md` no fim).
- `dashboard-server.ts` (`node:http`) so tem `GET /`, `/api/traces`, `/api/traces/:id`,
  `/api/tests`; nenhum `text/event-stream` em `src/` — o HTML atual faz polling a cada 3s.
- `ExecutionTraceEntrySchema` = `{ timestamp, activePersona, status, toolCalled, thought, model }`
  — sem identidade de agente nem ligacao pai->filho.
- `KiroUsage` le custo real (`metering_usage`), tokens, duracao e modelo de `~/.kiro/sessions`
  (255 sessoes, 95 com `parent_session_id`), mas `loadWindows()` le `.harness/audit/windows.json`
  que nao existe no alvo (atribuicao medida: 761,19 creditos em `nao-atribuido`, `semMetering: 39`).
- `@vue-flow/core` (`1.48.2`), `Background`, `Controls`, `pathfinding-edge` ja estao no
  `sin.frontend` (usados em `AreaInfographic.vue`); o harness nao tem front-end.

## Regras de negocio

- RN-1: aditivo e nao-bloqueante — nada altera `RunResult`, `executionTrace` existente, os
  `check-*` do `npm run check` nem o custo (0 credito).
- RN-2: transporte read-only e unidirecional — SSE (`text/event-stream`), padrao ja usado no
  `sin.backend` (`@Sse('connect-events')`); sem WebSocket.
- RN-3: SSOT em arquivo — cada evento vai para `.harness/logs/events.jsonl` (replay) e o estado
  duravel continua em `.harness/tasks/<id>.json`.
- RN-4: identidade de agente — `traceId` (= taskId/demanda), `agentId`, `parentId` (alinhado ao
  `parent_session_id` do Kiro), `squad`, `persona`, `phase`.
- RN-5: custo so da fonte `sessao-kiro` (nunca somar `estimativa`); atribuicao por janela em
  `.harness/audit/windows.json`.
- RN-6: palco visual reusa `@vue-flow`; sem SSE cai para polling de `/api/traces`.
- RN-7: acessibilidade — no = componente Vue com `aria`; `prefers-reduced-motion` desliga o
  movimento; contraste validado pelo pixel inspector do IN.

## Critérios de aceite

- **CA-1** — When uma etapa com fan-out roda, the system shall emitir `agent.started/iteration/finished` com `agentId` e `parentId`.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-2** — When o cliente conecta em `/events`, the servidor shall entregar `text/event-stream` e o cliente shall refletir a nova fase sem recarregar.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-3** — If o SSE cair, then the cliente shall degradar para polling de `/api/traces`.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-4** — When uma etapa termina, the system shall gravar a janela em `windows.json` e `ai ops cost --kiro` shall atribuir a etapa (fora de `nao-atribuido`).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-5** — When o palco desenha um fan-out, the UI shall mostrar o pai e os especialistas em paralelo com handoff.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-6** — If o agente falha, then the UI shall mostrar `phase=error` e o motivo.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-7** — When `prefers-reduced-motion` esta ativo, the UI shall nao animar o movimento dos agentes.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-8** — When os checks atuais rodam, the system shall manter `/api/traces`, `/api/tests` e `npm run check` verdes (regressao).
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- 3D (React Three Fiber / Three.js / Spline) — fica fora deste ciclo.
- WebSocket, banco de dados novo ou collector OpenTelemetry.
- Publicar em rede/producao ou alterar o `sin.backend`/`sin.frontend` do produto.

## Histórico

- 2026-12-16: spec criada a partir da analise arquitetural (Etapas 1-4); escopo do ajuste no `ai-harness`.
- 2026-12-16T21:48:19.848Z — aprovado por Ana Karla Santana <t-ana.santana@cni.com.br> (Notebook, origem git-config); sha 9e192f263926; avisos aceitos: 8
