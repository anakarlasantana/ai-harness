#!/usr/bin/env node
/**
 * check-monitor-fidelity.mjs — o monitor mostra trabalho REAL, e só ele (MON-007).
 *
 * Prova, com mutação negativa onde faz sentido:
 *  CA-4  delegação a subagente (Kiro `subagent`, Claude Code `Task`) grava início
 *        e fim da etapa com squad, persona, model e parentId; falha vira error;
 *  CA-5  etapa por `ai …` com provider kiro|openai|claude grava source=real e
 *        provider; com provider fake grava source=simulated;
 *  CA-6  o runner do check reprova quando um check escreve no log central real;
 *  CA-7  evento antigo sem `source` é classificado na leitura, sem reescrever o arquivo;
 *  MON-008 CA-1/2/3/5  regras de apresentação (visibleEvents, nowPanel, timelineOf).
 *
 * Workspaces com nome neutro e dois provedores (MON-007 RN-9). 0 crédito.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-fidelity-'));
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';
// Os casos de "real" precisam da classificação, não do rótulo forçado pelo runner.
delete process.env.HARNESS_EVENT_SOURCE;

const { EventBus, classifyEventSource, centralEventLogPath, readEventLines } = await import(path.join(RAIZ, 'dist', 'core', 'AgentEvent.js'));
const { Orchestrator } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));
const { visibleEvents, visibleProjects, nowPanel, timelineOf } = await import(path.join(RAIZ, 'dist', 'monitor', 'MonitorView.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};
const central = () => readEventLines(centralEventLogPath());

// Workspace "real" fica fora do diretório temporário (lá o evento seria `test`).
const CACHE = path.join(RAIZ, 'node_modules', '.cache-harness');
mkdirSync(CACHE, { recursive: true });
const ws = mkdtempSync(path.join(CACHE, 'alvo-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
mkdirSync(path.join(ws, '.kiro', 'agents'), { recursive: true });
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ umbrella: { providers: ['kiro', 'claude'], defaultAgent: 'harness-orchestrator' } }), 'utf8');
for (const [nome, model] of [['harness-orchestrator', 'auto'], ['harness-code', 'modelo-execucao'], ['harness-review', 'modelo-julgamento']]) {
  writeFileSync(path.join(ws, '.kiro', 'agents', `${nome}.json`), JSON.stringify({ name: nome, model }), 'utf8');
}

const hook = (evento, provider, agent, payload, env = {}) =>
  spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', ws, '--provider', provider, ...(agent ? ['--agent', agent] : [])], {
    cwd: ws,
    input: JSON.stringify(payload),
    env: { ...process.env, ...env },
  });

// ── CA-4: delegação no Kiro (subagent) ─────────────────────────────────────
const sessaoKiro = { KIRO_SESSION_ID: 'sessao-kiro-1' };
const entradaKiro = { stages: [{ name: 'impl', role: 'harness-code', prompt_template: 'T-1' }] };
hook('tool_call', 'kiro', 'harness-orchestrator', { hook_event_name: 'preToolUse', tool_name: 'subagent', tool_input: entradaKiro }, sessaoKiro);
let evs = central();
const inicio = evs.find((e) => e.agentId === 'harness-code@kiro' && e.phase === 'thinking');
ok('CA-4 kiro: início da delegação grava o agente delegado', !!inicio);
ok('CA-4 kiro: squad = etapa do agente (harness-code → code)', inicio?.squad === 'code', inicio?.squad);
ok('CA-4 kiro: model = modelo do agente delegado', inicio?.model === 'modelo-execucao', inicio?.model);
ok('CA-4 kiro: parentId = agente que delegou', inicio?.parentId === 'harness-orchestrator@kiro', inicio?.parentId);
ok('CA-4 kiro: provider e sessão', inicio?.provider === 'kiro' && inicio?.sessionId === 'sessao-kiro-1');
ok('CA-4 kiro: delegação a etapa vira passo do fluxo (start)', evs.some((e) => e.agentId === 'flow@sessao-kiro-1' && e.stage?.to === 'code' && e.stage?.state === 'start'));
hook('tool_result', 'kiro', 'harness-orchestrator', { hook_event_name: 'postToolUse', tool_name: 'subagent', tool_input: entradaKiro, tool_response: { success: true } }, sessaoKiro);
evs = central();
ok('CA-4 kiro: fim da delegação grava done', evs.some((e) => e.agentId === 'harness-code@kiro' && e.phase === 'done'));
ok('CA-4 kiro: passo do fluxo fecha (done)', evs.some((e) => e.agentId === 'flow@sessao-kiro-1' && e.stage?.to === 'code' && e.stage?.state === 'done'));
hook('tool_result', 'kiro', 'harness-orchestrator', { tool_name: 'subagent', tool_input: entradaKiro, tool_response: { success: false, error: 'teste falhou' } }, sessaoKiro);
const falha = central().filter((e) => e.agentId === 'harness-code@kiro').pop();
ok('CA-4 kiro: delegação que falha grava error com o motivo', falha?.phase === 'error' && falha?.error === 'teste falhou', JSON.stringify(falha));
// Mutação negativa: ferramenta comum não é delegação.
const antesRead = central().length;
hook('tool_call', 'kiro', 'harness-orchestrator', { tool_name: 'read', tool_input: { operations: [{ role: 'harness-review' }] } }, sessaoKiro);
ok('CA-4 kiro: ferramenta que não delega não cria agente filho', central().length === antesRead + 1 && !central().some((e) => e.agentId === 'harness-review@kiro'));

// ── OFF-002 CA-9: subagente conclui e sai (payload Kiro real sem tool_name) ──
{
  const sessao2 = { KIRO_SESSION_ID: 'sessao-kiro-2' };
  const entrada2 = { stages: [{ name: 'rev', role: 'harness-review', prompt_template: 'T-2' }] };
  hook('tool_call', 'kiro', 'harness-orchestrator', { hook_event_name: 'preToolUse', tool_name: 'subagent', tool_input: entrada2 }, sessao2);
  const filho = central().find((e) => e.agentId === 'harness-review@kiro' && e.sessionId === 'sessao-kiro-2');
  ok('CA-9 kiro: delegação gravada em thinking (sem done ainda)', filho?.phase === 'thinking', JSON.stringify(filho?.phase));
  const semDone = !central().some((e) => e.agentId === 'harness-review@kiro' && e.sessionId === 'sessao-kiro-2' && e.phase === 'done');
  ok('CA-9 kiro: antes do agent_end não há done (Kiro não manda postToolUse do subagent)', semDone);
  // O pai termina o turno (agent_end). O hook deve fechar as delegações pendentes da sessão.
  hook('agent_end', 'kiro', 'harness-orchestrator', { hook_event_name: 'stop' }, sessao2);
  const done = central().filter((e) => e.agentId === 'harness-review@kiro' && e.sessionId === 'sessao-kiro-2' && e.phase === 'done');
  ok('CA-9 kiro: agent_end do pai grava done para o subagente pendente', done.length >= 1, JSON.stringify(done.map((e) => e.phase)));
  ok('CA-9 kiro: done mantém parentId/handoff (vira SubagentStop)', done[0]?.parentId === 'harness-orchestrator@kiro' && Boolean(done[0]?.handoff), JSON.stringify(done[0] ?? null));

  // Mutação negativa: um subagente que já tinha `done` não é fechado de novo.
  const antes = central().filter((e) => e.agentId === 'harness-review@kiro' && e.sessionId === 'sessao-kiro-2' && e.phase === 'done').length;
  hook('old_tool_call', 'kiro', 'harness-orchestrator', { hook_event_name: 'preToolUse', tool_name: 'read', tool_input: {} }, sessao2);
  const depois = central().filter((e) => e.agentId === 'harness-review@kiro' && e.sessionId === 'sessao-kiro-2' && e.phase === 'done').length;
  ok('CA-9 kiro: subagente já concluído não recebe outro done', depois === antes, `${antes}→${depois}`);
}


// ── CA-4: delegação no Claude Code (Task) ──────────────────────────────────
hook('tool_call', 'claude', null, { hook_event_name: 'PreToolUse', session_id: 'sessao-claude-1', tool_name: 'Task', tool_input: { subagent_type: 'code-reviewer', description: 'revisar', prompt: 'p' } });
const claude = central().find((e) => e.agentId === 'code-reviewer@claude');
ok('CA-4 claude: Task grava o subagente delegado', !!claude && claude.phase === 'thinking');
ok('CA-4 claude: parentId = sessão do chat', claude?.parentId === 'chat@claude', claude?.parentId);
ok('CA-4 claude: provider=claude e sessão do payload', claude?.provider === 'claude' && claude?.sessionId === 'sessao-claude-1');

// ── CA-5: etapa por `ai …` com cada provider ───────────────────────────────
const orquestrador = new Orchestrator();
const bus = new EventBus(null, { centralCwd: ws });
const etapa = async (provider, traceId) => {
  await orquestrador.run({
    provider: { name: provider, async completion() { return { type: 'text', text: 'ok' }; } },
    systemPrompt: 's', userTask: 't', persona: 'developer', stage: 'code',
    taskMemory: { appendTrace: async () => undefined },
    task: { id: traceId, description: traceId, status: 'planned', filesChanged: [] },
    mcp: { start: async () => [], killAll: async () => undefined },
    registry: { isToolApproved: () => ({ approved: true }), list: () => [] },
    model: provider === 'fake' ? 'fake-model' : 'modelo-x', enableTools: false, maxIterations: 1, events: bus, traceId,
  });
  return central().filter((e) => e.traceId === traceId && !e.agentId.startsWith('flow@'));
};
for (const provider of ['kiro', 'openai', 'claude']) {
  const doProvider = await etapa(provider, `ETAPA-${provider}`);
  ok(`CA-5 ${provider}: etapa emite eventos`, doProvider.length >= 2, String(doProvider.length));
  ok(`CA-5 ${provider}: source=real e provider=${provider}`, doProvider.every((e) => e.source === 'real' && e.provider === provider), JSON.stringify(doProvider.map((e) => [e.source, e.provider])));
}
const fake = await etapa('fake', 'ETAPA-fake');
ok('CA-5 fake: provider de simulação grava source=simulated', fake.length > 0 && fake.every((e) => e.source === 'simulated'), JSON.stringify(fake.map((e) => e.source)));
process.env.HARNESS_EVENT_SOURCE = 'test';
const rotulado = await etapa('openai', 'ETAPA-rotulada');
delete process.env.HARNESS_EVENT_SOURCE;
ok('CA-5: HARNESS_EVENT_SOURCE (runner/simulação) vence a classificação', rotulado.length > 0 && rotulado.every((e) => e.source === 'test'));

// ── CA-7: classificação de evento antigo, sem reescrever o arquivo ──────────
const antigo = { v: 1, agentId: 'a', traceId: 't', squad: 'code', persona: 'p', phase: 'done', at: '2026-01-01T00:00:00Z' };
ok('CA-7: fake-model ⇒ simulated', classifyEventSource({ ...antigo, model: 'fake-model' }) === 'simulated');
ok('CA-7: HU-SIM-* ⇒ simulated', classifyEventSource({ ...antigo, traceId: 'HU-SIM-CENTRAL' }) === 'simulated');
ok('CA-7: DEMO-* ⇒ simulated', classifyEventSource({ ...antigo, traceId: 'DEMO-1234' }) === 'simulated');
ok('CA-7: cwd no diretório temporário ⇒ test', classifyEventSource({ ...antigo, cwd: path.join(tmpdir(), 'harness-x') }) === 'test');
ok('CA-7: cwd normal ⇒ real', classifyEventSource({ ...antigo, cwd: ws }) === 'real');
ok('CA-7: source gravado vence a dedução', classifyEventSource({ ...antigo, model: 'fake-model', source: 'real' }) === 'real');
// O dashboard só lê: classificar o replay não altera o arquivo.
const legado = path.join(process.env.HARNESS_HOME, 'legado.jsonl');
writeFileSync(legado, `${JSON.stringify({ ...antigo, model: 'fake-model' })}\n${JSON.stringify({ ...antigo, agentId: 'b', cwd: ws })}\n`, 'utf8');
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const antesHash = hash(legado);
const lidos = visibleEvents(readEventLines(legado));
ok('CA-7: leitura classifica e esconde o simulado', lidos.length === 1 && lidos[0].agentId === 'b');
ok('CA-7: o arquivo não foi reescrito', hash(legado) === antesHash);

// ── CA-6: o runner reprova check que escreve no log central real ────────────
const homeFalso = mkdtempSync(path.join(tmpdir(), 'harness-home-real-'));
const vaza = path.join(homeFalso, 'vaza.mjs');
const limpo = path.join(homeFalso, 'limpo.mjs');
const centralFalso = path.join(homeFalso, 'logs', 'events.jsonl');
const linhaTeste = JSON.stringify({ ...antigo, at: new Date(Date.now() + 1000).toISOString(), source: 'test' });
writeFileSync(vaza, `import fs from 'node:fs';fs.mkdirSync(${JSON.stringify(path.dirname(centralFalso))},{recursive:true});fs.appendFileSync(${JSON.stringify(centralFalso)}, ${JSON.stringify(linhaTeste + '\n')});`, 'utf8');
writeFileSync(limpo, `import fs from 'node:fs';import path from 'node:path';const f=path.join(process.env.HARNESS_HOME,'logs','events.jsonl');fs.mkdirSync(path.dirname(f),{recursive:true});fs.appendFileSync(f, ${JSON.stringify(linhaTeste + '\n')});`, 'utf8');
const runner = (arquivo) =>
  spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'run-check-isolated.mjs'), '--node', arquivo], { env: { ...process.env, HARNESS_HOME: homeFalso }, encoding: 'utf8' });
const rLimpo = runner(limpo);
ok('CA-6: check que usa o HARNESS_HOME do runner passa', rLimpo.status === 0, rLimpo.stderr);
ok('CA-6: o log central não recebeu linha do check limpo', !existsSync(centralFalso));
const rVaza = runner(vaza);
ok('CA-6: mutação negativa — check que escreve no log real reprova', rVaza.status === 1 && /monitor real/.test(rVaza.stderr), `${rVaza.status} ${rVaza.stderr}`);
const pkg = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
ok('CA-6: `npm run check` passa pelo runner isolado', /run-check-isolated\.mjs/.test(pkg.scripts.check), pkg.scripts.check);
rmSync(homeFalso, { recursive: true, force: true });

// ── MON-008: regras de apresentação ────────────────────────────────────────
const agora = Date.parse('2026-12-21T12:00:00Z');
const em = (min) => new Date(agora - min * 60000).toISOString();
const base = { v: 1, parentId: null, cwd: ws, project: 'alvo', provider: 'kiro' };
const amostra = [
  { ...base, agentId: 'dev@kiro', traceId: 'D-1', squad: 'code', persona: 'dev', phase: 'thinking', at: em(5), model: 'm1' },
  { ...base, agentId: 'dev@kiro', traceId: 'D-1', squad: 'code', persona: 'dev', phase: 'writing', at: em(2), model: 'm1', tool: 'write' },
  { ...base, agentId: 'rev@kiro', traceId: 'D-1', squad: 'review', persona: 'rev', phase: 'error', at: em(3), error: 'lint falhou' },
  { ...base, agentId: 'velho@kiro', traceId: 'D-0', squad: 'code', persona: 'velho', phase: 'thinking', at: em(90) },
  { ...base, agentId: 'fim@kiro', traceId: 'D-1', squad: 'qa', persona: 'fim', phase: 'done', at: em(1) },
  { ...base, agentId: 'sim@kiro', traceId: 'HU-SIM-1', squad: 'code', persona: 'sim', phase: 'thinking', at: em(1), model: 'fake-model' },
  { ...base, agentId: 'tmp@kiro', traceId: 'X', squad: 'code', persona: 'tmp', phase: 'thinking', at: em(1), cwd: path.join(tmpdir(), 'h'), project: 'harness-h' },
  { ...base, agentId: 'flow@D-1', traceId: 'D-1', squad: 'spec', persona: 'spec', phase: 'done', at: em(30), stage: { from: 'spec', to: 'spec', state: 'approved' }, actor: 'human', approvedBy: 'Pessoa X' },
  { ...base, agentId: 'flow@D-1', traceId: 'D-1', squad: 'code', persona: 'spec→code', phase: 'waiting', at: em(5), stage: { from: 'spec', to: 'code', state: 'start' }, model: 'm1' },
];
const vis = visibleEvents(amostra);
ok('MON-008 CA-1: padrão mostra só real e fora do tmp', !vis.some((e) => e.agentId === 'sim@kiro' || e.agentId === 'tmp@kiro'));
const comSim = visibleEvents(amostra, { includeSimulated: true });
ok('MON-008 CA-1: "mostrar simulação" traz os outros com a origem marcada', comSim.find((e) => e.agentId === 'sim@kiro')?.source === 'simulated' && comSim.find((e) => e.agentId === 'tmp@kiro')?.source === 'test');
ok('MON-008 CA-1: lista de projetos esconde pasta temporária por padrão', !visibleProjects(amostra).includes('harness-h') && visibleProjects(amostra, { includeSimulated: true }).includes('harness-h'));
const painel = nowPanel(vis, { now: agora });
const dev = painel.find((i) => i.agentId === 'dev@kiro');
ok('MON-008 CA-2: painel Agora traz o agente ativo', !!dev);
ok('MON-008 CA-2: com projeto, provedor, demanda, etapa, modelo, fase, ferramenta e tempo',
  dev?.project === 'alvo' && dev?.provider === 'kiro' && dev?.traceId === 'D-1' && dev?.stage === 'code' && dev?.model === 'm1' && dev?.phase === 'writing' && dev?.tool === 'write' && dev?.elapsedMs === 5 * 60000,
  JSON.stringify(dev));
ok('MON-008 CA-2: parado há mais de 15 min e concluído não aparecem', !painel.some((i) => i.agentId === 'velho@kiro' || i.agentId === 'fim@kiro'));
ok('MON-008 CA-2: meta do fluxo não vira item', !painel.some((i) => i.agentId.startsWith('flow@')));
ok('MON-008 CA-5: falha recente aparece primeiro, com motivo e etapa', painel[0]?.agentId === 'rev@kiro' && painel[0]?.error === 'lint falhou' && painel[0]?.stage === 'review');
const linha = timelineOf(vis, 'D-1');
ok('MON-008 CA-3: linha do tempo traz as etapas na ordem', linha.steps.map((s) => s.stage).join(',') === 'spec,code', linha.steps.map((s) => s.stage).join(','));
ok('MON-008 CA-3: gate humano com quem aprovou', linha.steps[0]?.approvedBy === 'Pessoa X' && linha.steps[0]?.actor === 'human');
ok('MON-008 CA-3: sem metrics.credits o custo é "sem medição" (null)', linha.credits === null);
ok('MON-008 CA-3: com medição, soma só o medido', timelineOf(visibleEvents([...amostra, { ...amostra[0], metrics: { credits: 1.25 } }]), 'D-1').credits === 1.25);

// ── MON-009 CA-4: `ai plan approve` emite o passo do plano com quem aprovou ─
{
  const { demandGateOf } = await import(path.join(RAIZ, 'dist', 'monitor', 'DemandGate.js'));
  const wsP = mkdtempSync(path.join(CACHE, 'alvo-plano-'));
  mkdirSync(path.join(wsP, '.harness'), { recursive: true });
  mkdirSync(path.join(wsP, 'spec', 'DEM-009-o-plano'), { recursive: true });
  // plano com 1 tarefa: G2 dispensado (caminho sem TTY)
  writeFileSync(
    path.join(wsP, 'spec', 'DEM-009-o-plano', 'requisito.md'),
    '---\nid: DEM-009\nestado: aprovado\n---\n\n## Critérios de aceite\n\n- **CA-1** — When algo, the system shall fazer.\n  prova: `unit:src/x.spec.ts`\n',
    'utf8',
  );
  writeFileSync(
    path.join(wsP, 'spec', 'DEM-009-o-plano', 'tarefas.md'),
    '- **T-1** · escopo: `src/a.ts` · fronteira: produto · cobre: CA-1 · wave: 1\n',
    'utf8',
  );
  const antes = central().length;
  spawnSync(process.execPath, [CLI, 'plan', 'approve', 'DEM-009', '--dir', wsP], { cwd: wsP, encoding: 'utf8' });
  const depois = central().slice(antes);
  const passo = depois.find((e) => e.agentId === 'flow@DEM-009' && e.stage?.to === 'plan');
  ok('MON-009 CA-4: `ai plan approve` emite o passo `plan`', !!passo && passo.stage?.state === 'approved', JSON.stringify(depois).slice(0, 300));
  ok('MON-009 CA-4: a dispensa do G2 carrega quem dispensou', passo?.actor === 'harness' && /dispensado/i.test(passo?.approvedBy ?? ''), JSON.stringify(passo));

  // MON-009 CA-8: portão e provas por critério lidos da spec (0 crédito)
  mkdirSync(path.join(wsP, 'src'), { recursive: true });
  writeFileSync(path.join(wsP, 'src', 'x.spec.ts'), '// existe\n', 'utf8');
  const gate = demandGateOf(wsP, 'DEM-009');
  ok('MON-009 CA-8: spec aprovada, sem próximo portão G1', gate.specApproved === true && gate.specState === 'aprovado', JSON.stringify(gate));
  ok('MON-009 CA-8: critério com a prova declarada e existente', gate.criteria.length === 1 && gate.criteria[0]?.proof === 'unit:src/x.spec.ts' && gate.criteria[0]?.proofExists === true, JSON.stringify(gate.criteria));
  const semSpec = demandGateOf(wsP, 'NAO-EXISTE');
  ok('MON-009 CA-8: demanda sem spec no alvo → sem-spec (não quebra)', semSpec.specState === 'sem-spec' && semSpec.criteria.length === 0);
  // CA-10: evento antigo (sem stageOrigin) continua visível e passa pelo painel
  const antigoSo = { ...base, agentId: 'velho@kiro', traceId: 'D-OLD', squad: 'chat', persona: 'velho', phase: 'thinking', at: em(1) };
  ok('MON-009 CA-10: evento antigo (sem stageOrigin) continua visível no painel', nowPanel(visibleEvents([antigoSo]), { now: agora }).some((i) => i.agentId === 'velho@kiro'));
  rmSync(wsP, { recursive: true, force: true });
}
rmSync(process.env.HARNESS_HOME, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-monitor-fidelity: tudo ok');
  process.exit(0);
}
console.error('  FAIL monitor-fidelity:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
