---
id: MON-003
titulo: Escritorio 3D interativo do harness (Three.js puro no campus, sem build)
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: pedido do mantenedor (17/12/2026) - evoluir o campus de squads (MON-001/002) para escritorio 3D com personagens por especialista, waypoints e handoff, mantendo 0 dependencia e o build atual (opcao C da matriz de decisao)
estado: skeleton
---

## História

Como mantenedor do harness, quero que o campus (`GET /`) ofereça uma **visão 3D interativa**
(escritório com salas por squad, personagens por especialista, waypoints por fase e feixes de
handoff) em cima do mesmo contrato de eventos (`AgentEvent`/SSE), para perceber em tempo real
quem está trabalhando, delegando ou travado — sem framework, sem bundler e sem quebrar o
`npm run check`.

## Contexto (medido em 17/12/2026)

- O front é `CAMPUS_HTML` em `src/cli/dashboard-server.ts` (string template, sem build). O
  `package.json` não tem UI; `three`/`react`/`babylon` ausentes.
- O contrato `AgentEvent` v1 (`src/core/AgentEvent.ts`) já entrega `squad`, `persona`, `phase`,
  `parentId`, `handoff?`, `location?`, `error?`. Hoje o `Orchestrator` emite só `thinking`,
  `done` e `error`; não emite `location`, `handoff` nem as fases `reading`/`writing`.
- `scripts/check-agent-event.mjs` prende a página por substring (`SQUADS = ['spec',...]`,
  `new EventSource('/events')`, `fetch('/api/traces')`, `aria-label`,
  `prefers-reduced-motion` + `transition: none`, `hud-agentes`/`hud-creditos`/`hud-eventos`,
  `e.handoff`, `e.error`). 46 checks no `npm run check`.
- Alternativa rejeitada: React Three Fiber (R3F/Drei) exigiria React 19 + bundler (JSX dentro
  de string `.ts` compilado por `tsc` sem `jsx`) e ~795 KB gzip contra ~171 KB do Three puro.
  Matriz medida: A (R3F) × B (Babylon, 75 MB) × C (Three via `importmap` CDN, 0 dep).

## Regras de negócio

- RN-1: aditivo — o HTML continua com TODOS os tokens que o `check-agent-event.mjs` exige; a
  grade CSS atual (`#rooms`, visão técnica) permanece no DOM e é o fallback do 3D.
- RN-2: zero dependência no `package.json` e zero bundler; o Three entra por
  `<script type="importmap">` (CDN jsDelivr, `three@0.170.0`), dentro de `try/catch`: sem CDN,
  sem WebGL ou sem `canvas`, a página fica exatamente como hoje (visão técnica).
- RN-3: o contrato v1 não muda; `location` e `handoff` são opcionais (compatível com JSONL
  antigo). Nenhum `RunResult`, `executionTrace` ou custo (0 crédito) é alterado.
- RN-4: `prefers-reduced-motion` desliga o loop de animação (render sob demanda/estático).
- RN-5: alternância fluida `Visão 3D ⇄ Visão Técnica` (classe no `<body>`, `localStorage`,
  query `?view=office|technical`); HUD glassmorphism reusa os ids `hud-*` e o feed.
- RN-6: performance: DPR limitado a 2, loop pausado em aba oculta (`visibilitychange`),
  teto de agentes animados (os demais ficam sentados/acinzentados), sem post-processing.

## Critérios de aceite

- **CA-1** — When `GET /` é requisitado, the system shall servir o HTML com o importmap do
  three e o canvas do escritório, mantendo os tokens exigidos pelo check (SQUADS, EventSource,
  /api/traces, aria-label, hud-*).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-2** — When o Three/WebGL/CDN falha, the system shall manter a visão técnica (grade de
  squads) visível e funcional, sem erro no console.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-3** — When um `AgentEvent` chega por SSE, the system shall posicionar o personagem na
  sala do `squad` e aplicar a pose/cor da `phase` (thinking, reading, writing, waiting, done,
  error) sem recarregar a página.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-4** — When um agente do fan-out emite `handoff` (ou apenas `parentId`), the system shall
  desenhar o feixe animado pai→filho no escritório.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-5** — When `prefers-reduced-motion` está ativo, the system shall não animar personagens
  (loop sob demanda) mantendo os estados visíveis.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-6** — When o usuário alterna a visão, the system shall trocar 3D ⇄ técnica de forma
  fluida preservando HUD, feed e conexão SSE.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-7** — When `npm run check` roda, the system shall manter os 46 checks verdes incluindo
  os novos asserts da MON-003 e a mutação negativa (HTML sem importmap reprova).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-8** — When a tela Harness HQ abre, the system shall mostrar salas temáticas (mobiliário,
  paredes, prop por squad) e avatares com acessório por persona, não cápsulas genéricas.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-9** — When o usuário clica num agente ou numa sala, the system shall focar a câmera
  (foco/tour/reset) e preencher o card de foco com os dados do agente.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-10** — When não há eventos reais (ou `?demo=1`), the system shall popular o palco com
  uma sessão simulada no cliente (botão Demo), mantendo 0 crédito.
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- React Three Fiber, Drei, Babylon, Spline ou bundler (Vite/esbuild) no harness.
- WebSocket, banco novo, modelo GLTF/asset binário externo ou CDN além do `three` do importmap.
- Alterar `AgentEvent` v1, `RunResult`, `executionTrace`, custo ou qualquer check existente.

## Histórico

- 2026-12-17: spec criada a partir do pedido do mantenedor (opção C da matriz de decisão 3D).
