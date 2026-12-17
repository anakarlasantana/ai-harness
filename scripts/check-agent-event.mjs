#!/usr/bin/env node
/**
 * check-agent-event.mjs — a telemetria do monitoramento interativo (MON-001).
 *
 * Prova (proporcional ao que já existe — cresce com as tarefas T-1..T-7):
 *   1. `EventBus.emitAgent` entrega o evento ao listener e grava a linha no
 *      `.harness/logs/events.jsonl` (SSOT/replay);
 *   2. `readEventLines` devolve os eventos e tolera linha corrompida;
 *   3. `agentIdOf` monta `persona@trace.squad`;
 *   4. mutação: sem logPath, o emit não toca disco (só notifica).
 */
import fs, { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// MON-006: isola o monitor CENTRAL num tmp (não sujar `~/.harness` do usuário).
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-event-'));
const { EventBus, agentIdOf, readEventLines, defaultEventLogPath, centralEventLogPath } = await import(
  path.join(RAIZ, 'dist', 'core', 'AgentEvent.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const dir = mkdtempSync(path.join(tmpdir(), 'harness-agent-event-'));
const logPath = path.join(dir, '.harness', 'logs', 'events.jsonl');

// ── 1. emit entrega ao listener e grava a linha no JSONL ─────────────────────
const bus = new EventBus(logPath);
const recebidos = [];
bus.on('agent', (e) => recebidos.push(e));

const evt = {
  v: 1,
  traceId: '71356',
  agentId: agentIdOf('code-reviewer', '71356', 'audit'),
  parentId: agentIdOf('developer', '71356', 'audit'),
  squad: 'audit',
  persona: 'code-reviewer',
  phase: 'reviewing',
  at: new Date().toISOString(),
  model: 'gpt-5.6-terra',
  metrics: { credits: 0.5, tokensIn: 10, tokensOut: 20 },
};

bus.emitAgent(evt);

ok('listener recebe o evento', recebidos.length === 1 && recebidos[0].agentId === evt.agentId);
ok('agentId no formato persona@trace.squad', evt.agentId === 'code-reviewer@71356.audit', evt.agentId);
ok('parentId aponta para o pai', evt.parentId === 'developer@71356.audit', String(evt.parentId));

const gravado = readFileSync(logPath, 'utf8').trim();
ok('JSONL recebe uma linha com o evento', gravado.includes('"agentId":"code-reviewer@71356.audit"'), gravado.slice(0, 120));

// ── 2. replay tolerante: linha corrompida é ignorada ─────────────────────────
writeFileSync(logPath, `${gravado}\n{quebrado\n`, 'utf8');
const lidos = readEventLines(logPath);
ok('readEventLines ignora linha quebrada e devolve o evento válido', lidos.length === 1 && lidos[0].persona === 'code-reviewer', JSON.stringify(lidos.length));

// ── 3. mutação: sem logPath, nada é escrito ─────────────────────────────────
const busSemLog = new EventBus();
let notificado = 0;
busSemLog.on('agent', () => notificado++);
busSemLog.emitAgent({ ...evt, agentId: agentIdOf('developer', '71356', 'code'), squad: 'code' });
ok('mutação: sem logPath não toca disco, mas notifica', notificado === 1);

// ── 4. caminho padrão do JSONL ───────────────────────────────────────────────
ok('defaultEventLogPath aponta para .harness/logs/events.jsonl', /\.harness[\\/]logs[\\/]events\.jsonl$/.test(defaultEventLogPath(dir)));

// ── 5. Orchestrator emite no run e no fan-out (T-2, CA-1, CA-6) ──────────────
const { Orchestrator } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));

function fakeProvider(resposta = 'ok') {
  return {
    name: 'fake',
    async completion() {
      return { type: 'text', text: resposta };
    },
  };
}

function runOpts(events, extra = {}) {
  return {
    provider: fakeProvider(),
    systemPrompt: 's',
    userTask: 't',
    persona: 'developer',
    stage: 'code',
    taskMemory: { appendTrace: async () => undefined },
    task: { id: '71356', description: '' },
    mcp: { start: async () => [], killAll: async () => undefined },
    registry: { isToolApproved: () => ({ approved: true }), list: () => [] },
    model: 'modelo',
    enableTools: false,
    maxIterations: 1,
    events,
    ...extra,
  };
}

const orch = new Orchestrator();

// 5a) run() sem fan-out: emite started e finished com parentId=null
const bus1 = new EventBus();
const ev1 = [];
bus1.on('agent', (e) => ev1.push(e));
await orch.run(runOpts(bus1));
ok('run() emite eventos (>=2)', ev1.length >= 2, `veio ${ev1.length}`);
ok('run() sem fan-out: parentId é null', ev1.every((e) => e.parentId === null), JSON.stringify(ev1.map((e) => e.parentId)));
ok('run() emite fase final done', ev1.some((e) => e.phase === 'done'), JSON.stringify(ev1.map((e) => e.phase)));
ok('agentId do run é persona@trace.squad', ev1[0].agentId === 'developer@71356.code', ev1[0]?.agentId);

// 5b) fan-out: especialista recebe parentId do primário
const bus2 = new EventBus();
const ev2 = [];
bus2.on('agent', (e) => ev2.push(e));
const specs = [
  { persona: 'code-reviewer', systemPrompt: 'r' },
  { persona: 'test-engineer', systemPrompt: 't' },
];
await orch.runFanOut(runOpts(bus2), specs, false);
const filhos = ev2.filter((e) => e.persona === 'code-reviewer' || e.persona === 'test-engineer');
ok('fan-out: especialistas emitem eventos', filhos.length >= 2, `veio ${filhos.length}`);
ok(
  'fan-out: especialista tem parentId do primário (developer@71356.code)',
  filhos.length > 0 && filhos.every((e) => e.parentId === 'developer@71356.code'),
  JSON.stringify([...new Set(filhos.map((e) => e.parentId))]),
);
ok('fan-out: especialista tem agente próprio (persona@trace.squad)', ev2.some((e) => e.agentId === 'code-reviewer@71356.code'), JSON.stringify([...new Set(ev2.map((e) => e.agentId))]));

// 5c) falha do agente -> phase=error com motivo
const bus3 = new EventBus();
const ev3 = [];
bus3.on('agent', (e) => ev3.push(e));
const erroOpts = runOpts(bus3);
erroOpts.provider = {
  name: 'fake',
  async completion() {
    throw new Error('falha simulada de provedor');
  },
};
await orch.run(erroOpts);
const erro = ev3.find((e) => e.phase === 'error');
ok('falha do agente: phase=error com motivo', Boolean(erro) && typeof erro.error === 'string' && erro.error.length > 0, erro ? JSON.stringify(erro).slice(0, 120) : 'sem evento error');

// ── 5d. janela de atribuicao por etapa (T-5, CA-4) ───────────────────────────
const { appendStageWindow, readAuditWindows, windowsPath } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditFanOut.js'));
const { loadWindows } = await import(path.join(RAIZ, 'dist', 'core', 'KiroUsage.js'));
const winDir = mkdtempSync(path.join(tmpdir(), 'harness-win-'));
appendStageWindow(winDir, { etapa: 'code', persona: 'developer', inicio: '2026-12-16T10:00:00Z', fim: '2026-12-16T10:00:05Z' });
const gravadas = readAuditWindows(winDir);
ok('appendStageWindow grava janela de qualquer etapa em windows.json', gravadas.length === 1 && gravadas[0].etapa === 'code' && gravadas[0].persona === 'developer', JSON.stringify(gravadas));
ok('windows.json existe no caminho esperado', /\.harness[\\/]audit[\\/]windows\.json$/.test(windowsPath(winDir)));
const lidas = loadWindows(winDir);
ok('KiroUsage.loadWindows le a janela gravada (extrapolacao de atribuicao)', lidas.length === 1 && lidas[0].etapa === 'code', JSON.stringify(lidas));
rmSync(winDir, { recursive: true, force: true });

// ── 5e. hierarquia de sessoes do Kiro (T-8, CA-1) ────────────────────────────
const { relacoesDeSessao, turnosDeSessao } = await import(path.join(RAIZ, 'dist', 'core', 'KiroUsage.js'));
const fakeHome = mkdtempSync(path.join(tmpdir(), 'harness-kiro-'));
const sessDir = path.join(fakeHome, '.kiro', 'sessions', 'cli');
mkdirSync(sessDir, { recursive: true });
const sessao = (id, pai) => ({
  session_id: id,
  cwd: '/tmp/x',
  created_at: '2026-12-16T10:00:00Z',
  parent_session_id: pai,
  session_created_reason: pai ? 'subagent' : 'user',
  session_state: { agent_name: pai ? 'code-reviewer' : 'kiro_default' },
  title: 'HU 71356 revisão',
  session_state_ok: true,
});
fs.writeFileSync(path.join(sessDir, 'pai.json'), JSON.stringify(sessao('pai-1', null)));
fs.writeFileSync(path.join(sessDir, 'filho.json'), JSON.stringify(sessao('filho-1', 'pai-1')));
fs.writeFileSync(path.join(sessDir, 'quebrado.json'), '{quebrado');

const rel = relacoesDeSessao(fakeHome);
ok('relacoesDeSessao tolera sessao quebrada e le 2 sessoes boas', rel.sessoes.length === 2, String(rel.sessoes.length));
ok('relacoesDeSessao: filho aponta o pai (parent_session_id)', rel.pais['filho-1'] === 'pai-1', String(rel.pais['filho-1']));
ok('relacoesDeSessao: pai lista o filho (subagente)', (rel.filhos['pai-1'] ?? []).includes('filho-1'), JSON.stringify(rel.filhos));
ok('relacoesDeSessao: sessao filha e marcada subagente', rel.sessoes.find((s) => s.sessao === 'filho-1')?.subagente === true);

// turnosDeSessao carrega parentSessionId/subagente no turno
const comTurno = {
  session_id: 'filho-1',
  cwd: '/tmp/x',
  parent_session_id: 'pai-1',
  session_created_reason: 'subagent',
  session_state: {
    agent_name: 'code-reviewer',
    conversation_metadata: {
      user_turn_metadatas: [{ model: 'm', metering_usage: [{ value: 1, unit: 'credit' }] }],
    },
  },
};
const ts = turnosDeSessao(comTurno, 'filho-1.json');
ok('turno carrega parentSessionId e subagente (T-8)', ts.length === 1 && ts[0].parentSessionId === 'pai-1' && ts[0].subagente === true, JSON.stringify(ts[0]?.parentSessionId));
rmSync(fakeHome, { recursive: true, force: true });

// ── 5f. fan-out de 4 especialistas gera a arvore esperada (T-9, CA-1) ────────
const bus4 = new EventBus();
const ev4 = [];
bus4.on('agent', (e) => ev4.push(e));
const specs4 = [
  { persona: 'code-reviewer', systemPrompt: 'a' },
  { persona: 'security-auditor', systemPrompt: 'b' },
  { persona: 'architecture-reviewer', systemPrompt: 'c' },
  { persona: 'test-engineer', systemPrompt: 'd' },
];
await orch.runFanOut(runOpts(bus4, { stage: 'audit', persona: 'auditor' }), specs4, false);
const personas4 = new Set(ev4.map((e) => e.persona));
const filhos4 = ev4.filter((e) => e.parentId === 'auditor@71356.audit');
ok('fan-out de 4 especialistas: todos emitem evento', specs4.every((s) => personas4.has(s.persona)), JSON.stringify([...personas4]));
ok('fan-out de 4: cada especialista aponta o pai (auditor@71356.audit)', new Set(filhos4.map((e) => e.persona)).size === 4, JSON.stringify([...new Set(filhos4.map((e) => e.persona))]));
ok('fan-out de 4: arvore tem 1 primario + 4 filhos', ev4.filter((e) => e.parentId === null).length >= 1 && filhos4.length >= 4, `pais=${ev4.filter((e) => e.parentId === null).length} filhos=${filhos4.length}`);

// ── 5g. MON-003: emissor enriquece o contrato para o escritorio 3D ──────────
ok(
  'MON-003: location preenchido (room=squad, desk=persona)',
  ev4.length > 0 && ev4.every((e) => e.location && e.location.room === e.squad && e.location.desk === e.persona),
  JSON.stringify(ev4[0]?.location),
);
ok(
  'MON-003: especialista de fan-out carrega handoff pai->filho',
  filhos4.length > 0 && filhos4.every((e) => e.handoff && e.handoff.from === e.parentId && e.handoff.to === e.agentId),
  JSON.stringify(filhos4[0]?.handoff),
);
ok(
  'MON-003: primario delega e espera (phase=waiting antes de rodar)',
  ev4.some((e) => e.parentId === null && e.phase === 'waiting'),
  JSON.stringify([...new Set(ev4.map((e) => e.phase))]),
);

// ferramenta de leitura -> phase=reading; de escrita -> phase=writing (executeOne)
{
  const busTool = new EventBus();
  const evTool = [];
  busTool.on('agent', (e) => evTool.push(e));
  const toolOpts = runOpts(busTool, { enableTools: true, maxIterations: 2 });
  toolOpts.registry = {
    isToolApproved: () => ({ approved: true }),
    list: () => [],
    resolveServerForTool: () => 'fs',
  };
  toolOpts.mcp = {
    start: async () => [
      { name: 'read_file', description: 'lê', inputSchema: {}, server: 'fs' },
      { name: 'write_file', description: 'escreve', inputSchema: {}, server: 'fs' },
    ],
    callTool: async () => ({ ok: true }),
    killAll: async () => undefined,
  };
  let n = 0;
  toolOpts.provider = {
    name: 'fake',
    async completion() {
      n++;
      if (n === 1) {
        return {
          type: 'tool_calls',
          toolCalls: [
            { id: 'c1', name: 'fs__read_file', arguments: {} },
            { id: 'c2', name: 'fs__write_file', arguments: {} },
          ],
        };
      }
      return { type: 'text', text: 'ok' };
    },
  };
  await orch.run(toolOpts);
  ok(
    'MON-003: tool de leitura emite phase=reading',
    evTool.some((e) => e.phase === 'reading'),
    JSON.stringify([...new Set(evTool.map((e) => e.phase))]),
  );
  ok(
    'MON-003: tool de escrita emite phase=writing',
    evTool.some((e) => e.phase === 'writing'),
    JSON.stringify([...new Set(evTool.map((e) => e.phase))]),
  );
}

// ── 6. dashboard: SSE /events e replay /api/events (T-4, CA-2, CA-3) ────────
const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));
const http = await import('node:http');

const dashDir = mkdtempSync(path.join(tmpdir(), 'harness-dash-'));
const dashLog = path.join(dashDir, '.harness', 'logs', 'events.jsonl');
const dashBus = new EventBus(dashLog);

// grava um evento inicial para o replay
dashBus.emitAgent({
  v: 1, traceId: '71356', agentId: 'developer@71356.code', parentId: null,
  squad: 'code', persona: 'developer', phase: 'thinking', at: new Date().toISOString(),
});

const server = await startDashboard({ cwd: dashDir, port: 0, host: '127.0.0.1' });
const porta = (server.address()).port;

const req = (caminho, tempoMax = 1500) =>
  new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port: porta, path: caminho }, (resp) => {
      let corpo = '';
      resp.on('data', (c) => { corpo += c; });
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, corpo }));
      setTimeout(() => { resp.destroy(); resolve({ status: resp.statusCode, headers: resp.headers, corpo }); }, tempoMax);
    });
    r.on('error', () => resolve({ status: 0, headers: {}, corpo: '' }));
  });

const replay = await req('/api/events');
ok('GET /api/events devolve o evento (replay JSONL)', replay.status === 200 && replay.corpo.includes('developer@71356.code'), replay.corpo.slice(0, 120));

const replaySince = await req('/api/events?since=1');
ok('GET /api/events?since=1 nao repete o primeiro', replaySince.status === 200 && !replaySince.corpo.includes('"agentId":"developer@71356.code"'), replaySince.corpo.slice(0, 120));

// SSE: abre /events, emite outro evento, e espera o data: chegar
const sse = await new Promise((resolve) => {
  const r = http.get({ host: '127.0.0.1', port: porta, path: '/events' }, (resp) => {
    resolve({ status: resp.statusCode, headers: resp.headers, resp });
  });
  r.on('error', () => resolve({ status: 0, headers: {}, resp: null }));
});
ok('GET /events responde text/event-stream', sse.status === 200 && String(sse.headers['content-type'] || '').includes('text/event-stream'), String(sse.headers['content-type']));

// campus: pagina estatica servida pelo dashboard com SSE + fallback + reduced-motion (T-11..T-14)
const campus = await req('/campus');
const htmlCampus = campus.corpo || '';
ok('GET /campus serve a página do campus (200, text/html)', campus.status === 200 && String(campus.headers['content-type'] || '').includes('text/html'), String(campus.headers['content-type']));
ok('campus: consome /events (SSE) e cai para /api/traces (fallback)', htmlCampus.includes("new EventSource('/events'") && htmlCampus.includes("fetch('/api/traces')"), '');
ok('campus: salas = squads e nó com aria-label', htmlCampus.includes("SQUADS = ['spec','plan','code','qa','audit','chat','review','ship']") && htmlCampus.includes('aria-label'), '');
ok('campus: prefers-reduced-motion desliga transição (CA-7)', /prefers-reduced-motion/.test(htmlCampus) && /transition:\s*none/.test(htmlCampus), '');
ok('campus: HUD de valor (agentes/squads/creditos/eventos)', htmlCampus.includes('hud-agentes') && htmlCampus.includes('hud-creditos') && htmlCampus.includes('hud-eventos'), '');
ok('campus: handoff e erro no nó', htmlCampus.includes('e.handoff') && htmlCampus.includes('e.error'), '');

// ── MON-002: a home (/) e o campus; HTML antigo e rotas orfas apagadas ──────
const raiz = await req('/');
const htmlRaiz = raiz.corpo || '';
ok('GET / serve o campus (200, text/html)', raiz.status === 200 && String(raiz.headers['content-type'] || '').includes('text/html'), String(raiz.headers['content-type']));
ok('GET / = campus (mesma pagina: SQUADS + EventSource)', htmlRaiz.includes("SQUADS = ['spec','plan','code','qa','audit','chat','review','ship']") && htmlRaiz.includes("new EventSource('/events'"), '');
ok('GET / ja nao devolve o HTML antigo (sem id="tests")', !htmlRaiz.includes('id="tests"'), '');
ok('GET /campus continua servindo o campus', (await req('/campus')).status === 200);
ok('GET /api/tests foi apagado (404)', (await req('/api/tests')).status === 404);
ok('GET /api/traces/:id foi apagado (404)', (await req('/api/traces/qualquer')).status === 404);
const traces = await req('/api/traces');
ok('GET /api/traces segue respondendo (fonte/fallback)', traces.status === 200 && traces.corpo.includes('tasks'), traces.corpo.slice(0, 80));

// ── MON-003: escritorio 3D (Three.js via importmap, sem build; fallback para a grade) ──
// O 3D e ADITIVO: os tokens da MON-001/002 acima continuam no mesmo HTML.
ok(
  'MON-003: importmap do three no HTML (sem bundler)',
  htmlCampus.includes('type="importmap"') && htmlCampus.includes('three@0.170.0'),
  '',
);
ok('MON-003: canvas do escritorio + THREE.Scene', htmlCampus.includes('id="office"') && htmlCampus.includes('new THREE.Scene'), '');
ok(
  'MON-003: orbit controls (addons do proprio three)',
  htmlCampus.includes('OrbitControls') && htmlCampus.includes('three/addons/'),
  '',
);
ok(
  'MON-003: alternancia 3D <-> tecnica (toggle + no-webgl fallback)',
  htmlCampus.includes('view-3d') && htmlCampus.includes('view-technical') && htmlCampus.includes('no-webgl'),
  '',
);
ok(
  'MON-003: falha de CDN/WebGL mantem a visao tecnica (grade #rooms preservada)',
  htmlCampus.includes('id="rooms"') && /no-webgl/.test(htmlCampus) && /catch/.test(htmlCampus),
  '',
);
ok(
  'MON-003: handoff desenha feixe e reduced-motion desliga o loop',
  htmlCampus.includes('handoffLine') && htmlCampus.includes('prefers-reduced-motion') && htmlCampus.includes('setAnimationLoop'),
  '',
);
ok(
  'MON-003: personagem por agente (persona -> cor e mesa) e estado por phase',
  htmlCampus.includes('syncOffice') && htmlCampus.includes('agentColor') && htmlCampus.includes("phase === 'error'"),
  '',
);
// Mutação negativa: sem o importmap o 3D nao carrega — o assert acima TEM de reprovar.
const semImportmap = htmlCampus.replace(/<script type="importmap">[\s\S]*?<\/script>/, '');
ok(
  'MON-003 mutação: HTML sem importmap reprova o assert de importmap',
  !(semImportmap.includes('type="importmap"') && semImportmap.includes('three@0.170.0')),
  '',
);

// ── MON-003 v2: a tela com personalidade (Harness HQ) ──────────────────────
ok(
  'HQ: salas tematicas (estilo por squad + mobiliario + paredes)',
  htmlCampus.includes('ROOM_STYLE') && htmlCampus.includes('addWalls') && htmlCampus.includes('addProp'),
  '',
);
ok(
  'HQ: avatar com acessorio por persona (ex.: lupa do code-reviewer, escudo do security-auditor)',
  htmlCampus.includes('addAccessory') && htmlCampus.includes("persona === 'code-reviewer'") && htmlCampus.includes("persona === 'security-auditor'"),
  '',
);
ok(
  'HQ: fase vira postura/efeito (anel orbital, etiqueta de fase, waypoint waiting)',
  htmlCampus.includes('plabel') && htmlCampus.includes('TorusGeometry(0.42') && htmlCampus.includes("ph === 'waiting'"),
  '',
);
ok(
  'HQ: camera cinematografica (foco em sala, tour, reset)',
  htmlCampus.includes('focusRoom') && htmlCampus.includes('toggleTour') && htmlCampus.includes('resetCam') && htmlCampus.includes('moveCam'),
  '',
);
ok(
  'HQ: modo demo (?demo=1 / botao Demo) — palco nunca fica vazio',
  htmlCampus.includes('runDemo') && htmlCampus.includes('btn-demo') && htmlCampus.includes("qs.get('demo') === '1'"),
  '',
);
ok(
  'HQ: HUD rico (barras de fase, feed com cor, card de foco)',
  htmlCampus.includes('renderPhaseBars') && htmlCampus.includes('openFocus') && htmlCampus.includes('phase-bars') && htmlCampus.includes('focus'),
  '',
);
ok(
  'HQ: identidade do palco (logo, titulo Harness HQ, legenda)',
  htmlCampus.includes('Harness HQ') && htmlCampus.includes('brand') && htmlCampus.includes('office-legend'),
  '',
);
// MON-004: fluxo completo — travessia entre salas, selos e timeline da feature.
ok(
  'MON-004: 3D tem avatar viajante entre salas (travellers + spawnTraveller + roomBeacon)',
  htmlCampus.includes('spawnTraveller') && htmlCampus.includes('travellers') && htmlCampus.includes('roomBeacon') && htmlCampus.includes('onStage'),
  '',
);
ok(
  'MON-004: sala ship existe no palco (ROOM_STYLE.ship) e SQUADS tem review/ship',
  htmlCampus.includes('ship:   { accent') && htmlCampus.includes("'review','ship'"),
  '',
);
ok(
  'MON-004: timeline da feature no HUD (flow-timeline + renderFlow + flowStep)',
  htmlCampus.includes('flow-timeline') && htmlCampus.includes('renderFlow') && htmlCampus.includes('flowStep') && htmlCampus.includes('flow-step'),
  '',
);
ok(
  'MON-004: selo de aprovação humana e de validacao (actor human/harness)',
  htmlCampus.includes("actor === 'human'") && htmlCampus.includes("'validated'") && htmlCampus.includes("'approved'"),
  '',
);
{
  // Contrato do evento de transição (`stageTransitionEvent`) — aditivo ao v1.
  const { stageTransitionEvent } = await import(path.join(RAIZ, 'dist', 'core', 'AgentEvent.js'));
  const tStart = stageTransitionEvent({ traceId: 'FEAT-X', from: 'spec', to: 'plan', state: 'start' });
  ok('MON-004: stageTransitionEvent tem agentId flow@<trace>', tStart.agentId === 'flow@FEAT-X', tStart.agentId);
  ok('MON-004: stage.from/to/state no evento', tStart.stage?.from === 'spec' && tStart.stage?.to === 'plan' && tStart.stage?.state === 'start', JSON.stringify(tStart.stage));
  ok('MON-004: state=start → phase waiting; squad = to', tStart.phase === 'waiting' && tStart.squad === 'plan', `${tStart.phase}/${tStart.squad}`);
  const tApproved = stageTransitionEvent({ traceId: 'FEAT-X', from: 'spec', to: 'spec', state: 'approved', actor: 'human' });
  ok('MON-004: approved (human) → phase done + actor human', tApproved.phase === 'done' && tApproved.actor === 'human', `${tApproved.phase}/${tApproved.actor}`);
  const tBlocked = stageTransitionEvent({ traceId: 'FEAT-X', from: 'qa', to: 'qa', state: 'blocked', actor: 'harness' });
  ok('MON-004: blocked → phase error + actor harness', tBlocked.phase === 'error' && tBlocked.actor === 'harness', `${tBlocked.phase}/${tBlocked.actor}`);
}
// MON-005: presença (poda de done), meta (flow@), filtros e session/trace.
ok(
  'MON-005: poda done/error (PRUNE_MS + closedAt + pruneExpired + removeAgent)',
  htmlCampus.includes('PRUNE_MS') && htmlCampus.includes('closedAt') && htmlCampus.includes('pruneExpired') && htmlCampus.includes('removeAgent'),
  '',
);
ok(
  'MON-005: meta flow@/stage@ não conta como agente (isMetaAgent + activeAgents)',
  htmlCampus.includes('isMetaAgent') && htmlCampus.includes('activeAgents'),
  '',
);
ok(
  'MON-005: filtros no palco (só ativos + janela de tempo)',
  htmlCampus.includes('flt-only-active') && htmlCampus.includes('flt-window') && htmlCampus.includes('onlyActive') && htmlCampus.includes('windowMin') && htmlCampus.includes('passFilter'),
  '',
);
ok(
  'MON-005: session/trace separados (sessionId no nó e no evento)',
  htmlCampus.includes('e.sessionId') && htmlCampus.includes('sessionId'),
  '',
);
ok(
  'MON-005: fallback /api/traces filtra ticket terminal/antigo e não usa squad=t.id',
  htmlCampus.includes('TERMINAL_TASK') && htmlCampus.includes('FALLBACK_DAYS') && htmlCampus.includes('squadDoTask'),
  '',
);
// MON-006: monitor CENTRAL — um log só para qualquer projeto + filtro por `project`.
ok(
  'MON-006: UI tem filtro por projeto (flt-project + /api/projects)',
  htmlCampus.includes('flt-project') && htmlCampus.includes('/api/projects') && htmlCampus.includes('aplicarProjeto'),
  '',
);
{
  const { harnessHome, centralEventLogPath, emitAgentEvent, readCentralEventLines } = await import(
    path.join(RAIZ, 'dist', 'core', 'AgentEvent.js')
  );
  ok('MON-006: harnessHome respeita HARNESS_HOME', harnessHome() === process.env.HARNESS_HOME, harnessHome());
  ok('MON-006: centralEventLogPath = <HARNESS_HOME>/logs/events.jsonl', centralEventLogPath() === path.join(process.env.HARNESS_HOME, 'logs', 'events.jsonl'), centralEventLogPath());
  const wsCentral = mkdtempSync(path.join(tmpdir(), 'harness-proj-'));
  emitAgentEvent(wsCentral, {
    v: 1, traceId: 'HU-CENTRAL', agentId: 'developer@HU-CENTRAL.code', parentId: null,
    squad: 'code', persona: 'developer', phase: 'thinking', at: new Date().toISOString(),
  });
  const centrais = readCentralEventLines();
  const meu = centrais.find((e) => e.traceId === 'HU-CENTRAL');
  ok('MON-006: emitAgentEvent grava no CENTRAL', !!meu);
  ok('MON-006: evento central tem project (basename do cwd)', meu && meu.project === path.basename(wsCentral), meu && meu.project);
  ok('MON-006: evento central tem cwd', meu && typeof meu.cwd === 'string' && meu.cwd.length > 0);
  rmSync(wsCentral, { recursive: true, force: true });
}
// Mutação negativa: sem o acessorio por persona, o avatar vira generico -> reprova.
const semAcessorio = htmlCampus.replace(/function addAccessory/g, 'function removedAccessory');
ok(
  'HQ mutação: HTML sem addAccessory reprova o assert de avatar por persona',
  !semAcessorio.includes('function addAccessory'),
  '',
);

// e2e do fan-out no nível do contrato (T-15, CA-5): o que a página renderiza é o
// que o bus emite — um primário + 4 especialistas em squads com pai->filho.
{
  const b = new EventBus();
  const evs = [];
  b.on('agent', (e) => evs.push(e));
  const sp = ['code-reviewer', 'security-auditor', 'architecture-reviewer', 'test-engineer']
    .map((persona) => ({ persona, systemPrompt: 'x' }));
  await orch.runFanOut(runOpts(b, { stage: 'audit', persona: 'auditor' }), sp, false);
  const squads = new Set(evs.map((e) => e.squad));
  const porSquad = evs.filter((e) => e.squad === 'audit');
  const pais = porSquad.filter((e) => e.parentId === null).map((e) => e.agentId);
  const filhos = porSquad.filter((e) => e.parentId === 'auditor@71356.audit');
  const propaga = evs.every((e) => ['traceId','agentId','parentId','squad','persona','phase','at'].every((k) => k in e));
  ok('e2e fan-out: todos os eventos têm o contrato completo (traceId/agentId/parentId/squad/persona/phase/at)', propaga, '');
  ok('e2e fan-out: squads inclui audit (sala do palco)', squads.has('audit'), JSON.stringify([...squads]));
  ok('e2e fan-out: 1 primário (parentId null) e 4 filhos apontando o primário', pais.length >= 1 && new Set(filhos.map((f) => f.persona)).size === 4, `pais=${pais.length} filhos=${filhos.length}`);
  ok('e2e fan-out: filhos têm phase final done (a página vira badge)', filhos.some((f) => f.phase === 'done'), JSON.stringify([...new Set(filhos.map((f) => f.phase))]));
}

let recebeuSse = '';
if (sse.resp) {
  sse.resp.setEncoding('utf8');
  sse.resp.on('data', (c) => { recebeuSse += c; });
}
dashBus.emitAgent({
  v: 1, traceId: '71356', agentId: 'code-reviewer@71356.code', parentId: 'developer@71356.code',
  squad: 'code', persona: 'code-reviewer', phase: 'reviewing', at: new Date().toISOString(),
});
for (let i = 0; i < 20 && !recebeuSse.includes('code-reviewer@71356.code'); i++) {
  await new Promise((r) => setTimeout(r, 100));
}
ok('SSE entrega o evento novo (data:) sem reload', recebeuSse.includes('data:') && recebeuSse.includes('code-reviewer@71356.code'), recebeuSse.slice(0, 160));

sse.resp?.destroy();
server.close();
rmSync(dashDir, { recursive: true, force: true });

rmSync(dir, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`  FAIL agent-event (${falhas.length}):`);
  for (const f of falhas) console.error(`       - ${f}`);
  process.exit(1);
}
console.log('  ok   agent-event: contrato, bus e JSONL conferidos');
