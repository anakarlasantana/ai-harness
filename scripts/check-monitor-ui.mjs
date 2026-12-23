#!/usr/bin/env node
/**
 * check-monitor-ui.mjs — a tela do monitor entrega o que a MON-008 promete.
 *
 * Sobe o dashboard real (startDashboard) contra um log de fixture e confere,
 * pela HTTP e pelo HTML servido (sem navegador, 0 crédito):
 *  CA-1  replay, SSE e projetos mostram só `real` por padrão; `include=simulated`
 *        traz o resto com a origem marcada; a página tem o filtro e o selo;
 *  CA-2  `/api/now` devolve o agente ativo com projeto, provedor, demanda, etapa,
 *        modelo, fase, ferramenta e tempo; a página tem o painel "Agora";
 *  CA-3  `/api/timeline` traz etapas, gate com quem aprovou e custo "sem medição";
 *  CA-4  sem trabalho real: `/api/now` vazio e a página tem o estado vazio com o comando;
 *  CA-5  falha aparece no "Agora" com motivo e etapa;
 *  CA-6  rótulo da sala dentro da própria sala e destaque ao passar o mouse;
 *  CA-7  regressão: SSE, fallback de polling e `prefers-reduced-motion` continuam.
 * A validação visual (screenshot) é feita com Playwright na auditoria.
 */
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-ui-'));
process.env.HARNESS_HOME = HOME;

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const log = path.join(HOME, 'logs', 'events.jsonl');
mkdirSync(path.dirname(log), { recursive: true });
const ALVO = path.join(RAIZ, 'node_modules', '.cache-harness', 'alvo-ui');
const em = (min) => new Date(Date.now() - min * 60000).toISOString();
const base = { v: 1, parentId: null, cwd: ALVO, project: 'alvo-ui', provider: 'kiro', source: 'real' };
const escrever = (eventos) => writeFileSync(log, eventos.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
const REAIS = [
  { ...base, agentId: 'flow@D-9', traceId: 'D-9', squad: 'spec', persona: 'spec', phase: 'done', at: em(20), stage: { from: 'spec', to: 'spec', state: 'approved' }, actor: 'human', approvedBy: 'Pessoa Y' },
  { ...base, agentId: 'harness-code@kiro', traceId: 'D-9', squad: 'code', persona: 'harness-code', phase: 'thinking', at: em(3), model: 'm-exec' },
  { ...base, agentId: 'harness-code@kiro', traceId: 'D-9', squad: 'code', persona: 'harness-code', phase: 'writing', at: em(1), model: 'm-exec', tool: 'write' },
  { ...base, agentId: 'harness-review@kiro', traceId: 'D-9', squad: 'review', persona: 'harness-review', phase: 'error', at: em(2), error: 'lint falhou' },
  // MON-009: o chat agiu (inferida) sem delegar -> a tela avisa
  { ...base, agentId: 'harness-orchestrator@kiro', traceId: 'D-9', squad: 'code', persona: 'harness-orchestrator', phase: 'testing', at: em(4), model: 'auto', tool: 'shell', stageOrigin: 'inferida', stageWhy: 'escrita', shellClass: 'writing' },
];
const SIMULADOS = [
  { v: 1, parentId: null, agentId: 'developer@HU-SIM-1.code', traceId: 'HU-SIM-1', squad: 'code', persona: 'developer', phase: 'thinking', at: em(1), model: 'fake-model', cwd: path.join(tmpdir(), 'harness-hu-x'), project: 'harness-hu-x' },
];
escrever([...REAIS, ...SIMULADOS]);

const { nowPanel, visibleEvents } = await import(path.join(RAIZ, 'dist', 'monitor', 'MonitorView.js'));
const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));
const server = await startDashboard({ cwd: RAIZ, port: 0 });
const porta = server.address().port;
const get = (rota) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: porta, path: rota }, (res) => {
      let corpo = '';
      res.on('data', (c) => (corpo += c));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] ?? '', corpo }));
    }).on('error', reject);
  });
const json = async (rota) => JSON.parse((await get(rota)).corpo);
/** Lê o primeiro lote do SSE e fecha. */
const sse = (rota) =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: porta, path: rota }, (res) => {
      let corpo = '';
      res.on('data', (c) => (corpo += c));
      setTimeout(() => { req.destroy(); resolve({ type: res.headers['content-type'] ?? '', dados: corpo.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))) }); }, 700);
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
  });

try {
  const html = (await get('/')).corpo;

  // CA-1
  const replay = await json('/api/events');
  ok('CA-1: replay padrão só com real', replay.events.length === REAIS.length && replay.events.every((e) => e.source === 'real'), String(replay.events.length));
  const comSim = await json('/api/events?include=simulated');
  ok('CA-1: include=simulated traz a simulação marcada', comSim.events.some((e) => e.traceId === 'HU-SIM-1' && e.source === 'simulated'));
  ok('CA-1: projetos padrão sem pasta temporária', JSON.stringify((await json('/api/projects')).projects) === '["alvo-ui"]');
  const fluxo = await sse('/events');
  ok('CA-1: SSE entrega text/event-stream só com real', fluxo.type.includes('text/event-stream') && fluxo.dados.length === REAIS.length && fluxo.dados.every((e) => e.source === 'real'), String(fluxo.dados.length));
  ok('CA-1: SSE com include=simulated entrega a simulação', (await sse('/events?include=simulated')).dados.some((e) => e.source === 'simulated'));
  ok('CA-1: página tem o filtro "Mostrar simulação"', html.includes('id="flt-simulated"') && html.includes('Mostrar simulação'));
  ok('CA-1: página marca o agente simulado com selo', html.includes('sim-badge') && html.includes("'simulação'"));

  // CA-2 e CA-5
  const agora = await json('/api/now');
  const code = agora.items.find((i) => i.agentId === 'harness-code@kiro');
  ok('CA-2: /api/now traz o agente ativo com os campos do painel',
    code && code.project === 'alvo-ui' && code.provider === 'kiro' && code.traceId === 'D-9' && code.stage === 'code' && code.model === 'm-exec' && code.phase === 'writing' && code.tool === 'write' && code.elapsedMs >= 3 * 60000 - 5000,
    JSON.stringify(code));
  ok('CA-2: página tem o painel "Agora"', html.includes('id="now-panel"') && html.includes('/api/now'));
  ok('CA-5: falha no "Agora" com motivo e etapa, antes dos demais', agora.items[0]?.agentId === 'harness-review@kiro' && agora.items[0]?.error === 'lint falhou' && agora.items[0]?.stage === 'review');
  ok('CA-5: o cartão do "Agora" desenha o motivo da falha', html.includes("'<div class=\"why\">✗ '"));
  // MON-009 CA-8: o painel traz origem da etapa, classe do shell e o aviso sem delegação
  const chat = agora.items.find((i) => i.agentId === 'harness-orchestrator@kiro');
  ok('MON-009 CA-8: /api/now traz a origem da etapa e a classe do shell', chat?.stageOrigin === 'inferida' && chat?.shellClass === 'writing', JSON.stringify(chat));
  ok('MON-009 CA-8: chat que agiu sem delegar aparece marcado (semDelegacao)', chat?.semDelegacao === true, JSON.stringify(chat));
  ok('MON-009 CA-8: o cartão desenha a origem e o aviso', html.includes('it.stageOrigin') && html.includes('sem delegação a agente de etapa'));
  ok('MON-009 CA-8: o detalhe mostra o portão e as provas (lidos da spec)', html.includes('próximo portão') && html.includes('provas que existem'));
  // MON-010 CA-7: alerta de fluxo aparece UMA vez no painel Agora (regra+etapa), não por evento
  const alertaA = { ...base, agentId: 'flow@D-A', traceId: 'D-A', squad: 'review', persona: 'alerta:revisao-propria', phase: 'error', at: em(1), error: 'revisao-propria: x' };
  const alertaB = { ...alertaA, at: em(2) };
  const alertaC = { ...alertaA, squad: 'code' };
  const comAlerta = nowPanel(visibleEvents([...REAIS, alertaA, alertaB, alertaC]), { now: Date.now() });
  const nReview = comAlerta.filter((i) => i.persona === 'alerta:revisao-propria' && i.stage === 'review').length;
  const nCode = comAlerta.filter((i) => i.persona === 'alerta:revisao-propria' && i.stage === 'code').length;
  ok('MON-010 CA-7: 2 eventos do mesmo alerta(regra+etapa) viram 1 item', nReview === 1, String(nReview));
  ok('MON-010 CA-7: mesma regra em outra etapa é outro item', nCode === 1, String(nCode));

  // CA-3
  const linha = await json('/api/timeline?trace=D-9');
  ok('CA-3: linha do tempo com gate e quem aprovou', linha.steps[0]?.stage === 'spec' && linha.steps[0]?.approvedBy === 'Pessoa Y');
  ok('CA-3: custo sem medição', linha.credits === null);
  ok('CA-3: detalhe pede a linha do tempo ao clicar', html.includes('/api/timeline') && html.includes('sem medição'));

  // CA-6
  ok('CA-6: rótulo da sala dentro da própria sala (não na parede do fundo)', /labelSprite\(squad, st\.accent, x, [\d.]+, z \+ [\d.]+/.test(html) && !html.includes('labelSprite(squad, st.accent, x, 2.75, z - roomSize/2'));
  ok('CA-6: destaque da sala sob o mouse', html.includes('function destacarSala') && html.includes('salaNoPonto(ev)'));

  // CA-7 (regressão)
  ok('CA-7: fallback de polling de /api/traces continua', html.includes("fetch('/api/traces')") && (await get('/api/traces')).status === 200);
  ok('CA-7: prefers-reduced-motion continua desligando o movimento', html.includes('prefers-reduced-motion: reduce'));

  // CA-4: sem trabalho real → vazio (mutação: só simulação no log)
  escrever(SIMULADOS);
  const vazio = await json('/api/now');
  ok('CA-4: só simulação no log ⇒ /api/now vazio', vazio.items.length === 0);
  ok('CA-4: só simulação no log ⇒ replay vazio (nenhum avatar)', (await json('/api/events')).events.length === 0);
  ok('CA-4: página tem o estado vazio com o comando para começar', html.includes('nenhum trabalho real em andamento') && html.includes('ai ops umbrella check'));
} finally {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
}

if (falhas.length === 0) {
  console.log('\ncheck-monitor-ui: tudo ok');
  process.exit(0);
}
console.error('  FAIL monitor-ui:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
