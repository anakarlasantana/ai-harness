# Tasks — MON-003

Cada tarefa é uma fatia vertical com prova que **falha antes** e passa depois.
Tudo em `ai-harness`, zero dependência nova (Three via importmap CDN).

## Fase 0 — Spec e guarda

- [x] **T-1 · Spec MON-003** (CA-1..CA-7) — `spec/MON-003-escritorio-3d-interativo/`
  (`requisito.md`, `design.md`, `tasks.md`, `plano-de-teste.md`) no molde MON-001/MON-002.
- [x] **T-2 · Asserts vermelhos no check** (CA-1, CA-2, CA-5, CA-6, CA-7) —
  `scripts/check-agent-event.mjs`: `type="importmap"`, `three@0.170.0`, `id="office"`,
  `new THREE.Scene`, `OrbitControls`, toggle `view-3d`/`view-technical`, fallback
  `no-webgl`; mutação negativa: HTML sem `type="importmap"` reprova o assert.

## Fase 1 — Cena base

- [x] **T-3 · Importmap + canvas + fallback** (CA-1, CA-2) — `src/cli/dashboard-server.ts`:
  `<script type="importmap">`, `<canvas id="office">` sobre `#rooms`, `try/catch` do import
  com `document.body.classList.add('no-webgl')` mostrando a visão técnica.
- [x] **T-4 · Escritório base** (CA-1) — cena: `WebGLRenderer` (DPR ≤ 2), câmera,
  `OrbitControls`, luzes, piso, salas por squad (5 fixas + dinâmicas), mesas, nome em sprite.

## Fase 2 — Personagens, waypoints, animação

- [x] **T-5 · Personagens** (CA-3) — `Group` por `agentId` (cápsula + cabeça), cor por hash
  do `persona`, mesa na sala do `squad`; `lerp` até o waypoint; pose/cor por `phase`
  (`thinking`, `reading`, `writing`, `testing`, `reviewing`, `waiting`, `done`, `error`,
  `idle`); `error` vermelho + motivo.
- [x] **T-6 · Handoff** (CA-4) — `THREE.Line` + sprite viajante do `from` ao `to`
  (`e.handoff` ou `parentId`), some depois de ~1,2 s.
- [x] **T-7 · Movimento reduzido e performance** (CA-5) — `prefers-reduced-motion` sem
  animação (render sob demanda), `visibilitychange` pausa o loop, teto de agentes animados.

## Fase 3 — Binding, alternância e emissor

- [x] **T-8 · Binding com o estado real** (CA-3, CA-6) — `push(e)` alimenta `store` + `dirty`;
  `syncOffice(byId)` no loop; fallback `/api/traces` também alimenta o 3D.
- [x] **T-9 · Alternância e HUD glass** (CA-6) — toggle `Visão 3D ⇄ Visão Técnica`
  (`<body class>`, `?view=`, `localStorage`), HUD glassmorphism com os ids `hud-*` preservados.
- [x] **T-10 · Emissor aditivo** (CA-3, CA-4) — `Orchestrator.emitAgent`: `location`;
  `runOne`: `handoff`; `executeOne`: `phase` `reading`/`writing` por tool; `runFanOut`:
  `waiting` no primário.

## Fase 4 — Docs e fechamento

- [x] **T-11 · Docs** (CA-7) — `docs/verificacao-e-testes.md` (Dashboard) e
  `docs/glossario.md` (`ai ops dashboard`): visão 3D, alternância, fallback.
- [x] **T-12 · Fechamento** (CA-7) — `npm run build && npm run typecheck && npm run check`
  (EXIT 0), `node scripts/simulate-campus.mjs` + `ai ops dashboard` conferidos.

## Ordem

T-1 → T-2 → T-3 → T-4 → T-5 → T-6 → T-7 → T-8 → T-9 → T-10 → T-11 → T-12.

## Fase 5 — v2: Harness HQ (personalidade visual)

- [x] **T-13 · Shell Harness HQ** (CA-8) — top bar com logo, status pill, botões Demo/Tour/Resetar,
  HUD glass (Pulso, Fases agora, Últimos eventos, Foco, legenda).
- [x] **T-14 · Salas temáticas** (CA-8) — `ROOM_STYLE` por squad, paredes cutaway com led strip e
  janela, 5 mesas com monitor/teclado/cadeira, prop por sala, planta e rótulo em sprite.
- [x] **T-15 · Avatar por persona** (CA-8) — `addAccessory` (lupa, escudo, flask, prancheta, halo,
  paleta, crachá), `PERSONA_COLOR`, visor, etiqueta de nome e de fase.
- [x] **T-16 · Fase como postura/efeito** (CA-3) — anel orbital, bob, salto em done, pisca em error,
  teclado aceso em writing, `waiting` no centro da sala, waypoint.
- [x] **T-17 · Câmera e foco** (CA-9) — `moveCam`, `focusRoom`, `resetCam`, `toggleTour`, clique em
  agente → card de foco, duplo clique no chão → foca a sala.
- [x] **T-18 · Demo e palco nunca vazio** (CA-10) — `runDemo()` no cliente (botão e `?demo=1`).
- [x] **T-19 · Asserts + mutação + docs** (CA-7..CA-10) — `check-agent-event.mjs` (asserts HQ +
  mutação negativa de `addAccessory`), `design.md` §6, docs/README/glossário.
- [x] **T-20 · Validação** — build, typecheck, `npm run check` (EXIT 0), simulação do módulo 3D
  com stub de THREE e smoke do dashboard.
