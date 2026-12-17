# Design — MON-003: escritório 3D interativo (Three.js puro, sem build)

**Fonte:** `requisito.md` (CAs). **Repo:** `ai-harness` apenas. **Zero dependência nova,
zero bundler** (opção C da matriz de decisão 3D, 17/12/2026).

## 0. Onde vive

Tudo em `src/cli/dashboard-server.ts` → `CAMPUS_HTML`:

- `<script type="importmap">` aponta `three` para o módulo ESM do CDN (`three@0.170.0`) e
  `three/addons/` para `examples/jsm/`;
- `<canvas id="office">` cobre a grade CSS (`#rooms`) dentro de `.campus`;
- `#rooms` **continua no DOM** (visão técnica). É o fallback quando o Three/CDN/WebGL falha e
  carrega os tokens que o `check-agent-event.mjs` exige;
- `<script type="module">` carrega `three` em `try/catch` e só então monta a cena.

## 1. Cena

- `WebGLRenderer({ antialias: true, alpha: true })`, DPR limitado a 2;
- `PerspectiveCamera` + `OrbitControls` (addons do próprio `three`, sem Drei);
- luz ambiente + hemisférica + direcional; piso do escritório;
- **5 salas fixas** (`spec`, `plan`, `code`, `qa`, `audit`) + sala dinâmica para qualquer outro
  `squad` que apareça; 5 mesas por sala; nome da sala num `CanvasTexture` (sprite);
- personagem = `Group` (cápsula + cabeça) com cor determinística por hash do `persona`.

## 2. Movimento e estados

- `store.byId` (o mesmo do HUD) alimenta `syncOffice()`; cada `AgentEvent` atualiza o alvo;
- `lerp` da posição atual até o waypoint do estado a cada frame (`clock.getDelta()`), sem
  atravessar a sala (waypoint = mesa da persona na sala do squad);
- pose/cor por `phase`: `thinking` (anel pulsante), `reading` (inclinado), `writing`
  (emissiva no teclado), `testing`/`reviewing` (ponto de bancada/reunião), `waiting` (centro,
  ícone de espera), `done` (sentado, luz da mesa apaga), `error` (vermelho intermitente +
  motivo), `idle` (cinza);
- **handoff**: `e.handoff` (ou `parentId`) desenha `THREE.Line` do `from` ao `to` com um sprite
  viajante (~1,2 s) e depois some;
- `prefers-reduced-motion`: loop não anima (render sob demanda ao chegar evento);
- `visibilitychange`: loop pausado em aba oculta; teto de agentes animados (acima disso, o
  excedente fica sentado/acinzentado).

## 3. HUD e alternância

- toggle `Visão 3D ⇄ Visão Técnica` no header (classe no `<body>`, `?view=office|technical`,
  `localStorage`); HUD glassmorphism (`backdrop-filter: blur`) reusa os ids `hud-agentes`,
  `hud-squads`, `hud-creditos`, `hud-eventos` e o `feed`;
- SSE (`/events`) e fallback (`/api/traces`) **não mudam**; o `push(e)` alimenta `store` e
  marca `dirty` para o render 3D.

## 4. Emissor de eventos (aditivo ao `v: 1`)

- `Orchestrator.emitAgent`: preenche `location: { room: opts.stage, desk: opts.persona }`;
- `Orchestrator.runOne` (fan-out): `handoff: { from: parentId, to: agentId, reason: 'fan-out' }`;
- `Orchestrator.executeOne`: emite `phase: 'reading'` (tool de leitura) ou `'writing'` (tool de
  escrita) — eventos extras, compatíveis com os asserts existentes;
- `Orchestrator.runFanOut`: `waiting` no primário enquanto os filhos rodam.

Definição de "tool de leitura": `/^(read|grep|glob|search|list|find|get|fetch|view)/i`;
o resto é escrita/ação (`write|edit|patch|create|delete|run|bash|exec|apply`).

## 5. Check e docs

- `scripts/check-agent-event.mjs`: asserts de importmap, `id="office"`, `new THREE.Scene`,
  toggle 3D (strings), e **mutação negativa**: `htmlCampus.replace('type="importmap"', '')`
  deixa de ter importmap → reprova;
- `scripts/simulate-campus.mjs` ganha `reading`/`writing`/`waiting` e um handoff;
- `docs/verificacao-e-testes.md` e `docs/glossario.md` descrevem a visão 3D e a alternância.

## 6. v2 (17/12/2026) — Harness HQ: a tela com personalidade

Reformulação visual do `CAMPUS_HTML` (mesmo contrato: rotas, `AgentEvent`, zero dependência,
Three via importmap). Motivo: a v1 (cápsulas + grid) foi avaliada sem personalidade para
apresentação a especialistas.

- **Shell**: top bar com logo, "AI Harness · Harness HQ", status pill (`ao vivo` / `fallback` /
  `demo`), botões `Escritório 3D ⇄ Visão técnica`, `Demo`, `Tour`, `Resetar`; layout full-height
  com HUD lateral glass (Pulso, Fases agora, Últimos eventos, Foco, legenda de fases).
- **Escritório**: piso + grid glow + estrelas; 5 salas temáticas (`ROOM_STYLE` por squad:
  accent, cor de piso, prop) + salas dinâmicas; paredes cutaway com led strip, janela e
  moldura; 5 mesas com monitor/teclado/cadeira; props por sala (quadro de post-its, blueprint
  com lupa, parede de monitores, bancada QA, painel de laudo); planta decorativa; rótulo da
  sala em sprite.
- **Avatares**: torso + pernas + cabeça + visor; acessório por persona (`addAccessory`): lupa
  (code-reviewer), escudo (security-auditor), flask (test-engineer), prancheta
  (architecture-reviewer/project-manager), halo (techlead), paleta (ui-ux-designer), crachá
  (default); cor curada por persona (`PERSONA_COLOR`, fallback hash); etiqueta de nome e de
  fase (sprites atualizados por `applyPhase`).
- **Fase como postura/efeito**: anel no chão com cor+pulso; anel orbital Torus em
  thinking/reviewing/reporting; bob em thinking; salto curto em done; pisca emissivo + anel
  vermelho em error; teclado aceso em writing; `waiting` vai ao centro da sala com `lookAt`;
  monitor e etiqueta acompanham a fase.
- **Handoff**: linha + esfera viajante (`handoffLine`), 1,25 s.
- **Câmera**: `moveCam` com easeInOutQuad; clique num agente → card de foco + aproxima;
  duplo clique no chão → foca a sala mais próxima; `focusRoom`/`resetCam`/`toggleTour`
  (tour percorre as salas a cada 3,2 s).
- **Demo**: `runDemo()` (botão ou `?demo=1`) injeta a sessão simulada no cliente (primário +
  4 especialistas, handoff, erro, done) — o palco nunca fica vazio numa apresentação.
- **HUD**: barras de fase (`renderPhaseBars`), feed com ponto colorido por fase, contador,
  card de Foco com persona/fase/squad/modelo/demanda/id/handoff/duração/tokens/erro.
- **Acessibilidade/fallback**: `aria-label` no canvas e nos nós da visão técnica; `#rooms`
  continua no DOM; `prefers-reduced-motion` desliga loop/tour; falha de CDN/WebGL → `no-webgl`.
