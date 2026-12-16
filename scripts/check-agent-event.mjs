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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { EventBus, agentIdOf, readEventLines, defaultEventLogPath } = await import(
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
