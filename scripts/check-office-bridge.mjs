#!/usr/bin/env node
/**
 * check-office-bridge.mjs — a ponte do harness para o `agent-office-3d`.
 *
 * A ponte (src/monitor/OfficeBridge.ts) traduz o `AgentEvent` do harness para o
 * payload que o adapter `claude-code` do agent-office-3d aceita. Aqui se prova
 * a tradução (função pura) e o contrato do envelope, sem rede:
 *
 *   CA-1  agentId/sessionId válidos: officeIdOf normaliza para o charset do adapter;
 *   CA-2  fases → hook_event_name: waiting→SessionStart, thinking(sem tool)→UserPromptSubmit,
 *         tool→PreToolUse, done→Stop, error→PostToolUseFailure/StopFailure;
 *   CA-3  delegação (parentId+handoff) → SubagentStart/Stop com agent_id=agentId e agent_type=persona;
 *   CA-4  erro classifica error_kind (sem texto bruto) e is_interrupt em abort;
 *   CA-5  envelope { v:1, source:'hook', ts, payload } e `sendOfficeEvent` é no-op sem config;
 *   CA-6  mutação negativa: sem `tool` o evento de ferramenta não carrega tool_name; sem id válido → null.
 *
 * 0 crédito; não toca no serviço real (sem config o send é no-op).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Isola de qualquer config real da máquina: ponte lê $AGENT_OFFICE_HOME.
process.env.AGENT_OFFICE_HOME = path.join(RAIZ, 'node_modules', '.cache-harness', 'office-inexistente-' + process.pid);
delete process.env.AGENT_OFFICE_PORT;

const b = await import(path.join(RAIZ, 'dist', 'monitor', 'OfficeBridge.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};
const base = {
  v: 1,
  traceId: 'DEMO-1',
  agentId: 'chat@cline',
  parentId: null,
  squad: 'chat',
  persona: 'chat',
  phase: 'waiting',
  at: new Date().toISOString(),
  sessionId: 'sessao.x@1',
  cwd: '/tmp/alvo',
};

// CA-1: id válido para o charset do adapter
ok('CA-1: officeIdOf normaliza para [A-Za-z0-9_-]', b.officeIdOf('sessao.x@1') === 'sessao_x_1', b.officeIdOf('sessao.x@1'));
ok('CA-1: officeIdOf vazio → undefined', b.officeIdOf('   ') === undefined);

// CA-2: fases → hook_event_name
ok('CA-2: waiting → SessionStart', b.hookEventOf({ ...base, phase: 'waiting' }) === 'SessionStart');
ok('CA-2: thinking sem tool → UserPromptSubmit', b.hookEventOf({ ...base, phase: 'thinking' }) === 'UserPromptSubmit');
ok('CA-2: tool → PreToolUse', b.hookEventOf({ ...base, phase: 'writing', tool: 'write_to_file' }) === 'PreToolUse');
ok('CA-2: done → Stop', b.hookEventOf({ ...base, phase: 'done' }) === 'Stop');
ok('CA-2: error sem tool → StopFailure', b.hookEventOf({ ...base, phase: 'error' }) === 'StopFailure');
ok('CA-2: error com tool → PostToolUseFailure', b.hookEventOf({ ...base, phase: 'error', tool: 'bash' }) === 'PostToolUseFailure');

// CA-3: delegação → subagent
const filho = {
  ...base,
  traceId: 'T',
  sessionId: 'T',
  agentId: 'harness-review@cline',
  parentId: 'harness-code@cline',
  persona: 'harness-review',
  phase: 'thinking',
  handoff: { from: 'harness-code@cline', to: 'harness-review@cline', reason: 'delegacao' },
};
const pFilho = b.toOfficePayload(filho);
ok('CA-3: delegação vira SubagentStart', pFilho && pFilho.hook_event_name === 'SubagentStart', JSON.stringify(pFilho));
ok('CA-3: subagent leva agent_id e agent_type (persona)', pFilho && pFilho.agent_id === 'harness-review_cline' && pFilho.agent_type === 'harness-review');
const pFilhoDone = b.toOfficePayload({ ...filho, phase: 'done', handoff: filho.handoff });
ok('CA-3: delegação concluída vira SubagentStop', pFilhoDone && pFilhoDone.hook_event_name === 'SubagentStop');

// CA-4: erro classificado sem texto bruto
const pErr = b.toOfficePayload({ ...base, phase: 'error', error: 'permission denied: EACCES', tool: 'bash' });
ok('CA-4: error_kind=permission', pErr && pErr.error_kind === 'permission', JSON.stringify(pErr));
ok('CA-4: não vaza o texto do erro', pErr && !JSON.stringify(pErr).includes('EACCES'));
const pAbort = b.toOfficePayload({ ...base, phase: 'error', error: 'aborted by user' });
ok('CA-4: abort marca is_interrupt', pAbort && pAbort.is_interrupt === true);

// CA-5: envelope e no-op sem config
const env = b.toOfficeEnvelope({ ...base, phase: 'thinking' }, 111);
ok('CA-5: envelope { v:1, source:"hook", ts, payload }', env && env.v === 1 && env.source === 'hook' && env.ts === 111 && env.payload && env.payload.hook_event_name === 'UserPromptSubmit');
ok('CA-5: sem config, sendOfficeEvent é no-op (false)', b.sendOfficeEvent({ ...base, phase: 'thinking' }) === false);

// CA-6: mutação negativa
const semTool = b.toOfficePayload({ ...base, phase: 'writing' });
ok('CA-6 mutação: sem `tool` não há tool_name em PreToolUse', semTool && semTool.hook_event_name === 'PreToolUse' && !semTool.tool_name, JSON.stringify(semTool));
ok('CA-6 mutação: sem id válido → null', b.toOfficePayload({ ...base, sessionId: '   ', traceId: '' }) === null);

// ── OFF-001: fim de SESSÃO sai do escritório; model real; título; watchdog ────
const hook = await import(path.join(RAIZ, 'dist', 'hooks', 'HarnessHook.js'));
// CA-1: SessionShutdown/SessionEnd → session_end (e nunca agent_end)
ok('OFF-001 CA-1: SessionShutdown → session_end', hook.normalizarEvento('SessionShutdown') === 'session_end');
ok('OFF-001 CA-1: SessionEnd → session_end', hook.normalizarEvento('SessionEnd') === 'session_end');
ok('OFF-001 CA-1: session_end → fase session_end', hook.faseDoEvento('session_end') === 'session_end');
ok('OFF-001 CA-1: TaskComplete continua agent_end (não session_end)', hook.normalizarEvento('TaskComplete') === 'agent_end');
// CA-2: session_end → SessionEnd; done continua Stop
ok('OFF-001 CA-2: session_end → SessionEnd', b.hookEventOf({ ...base, phase: 'session_end' }) === 'SessionEnd');
ok('OFF-001 CT-003: done continua Stop (não SessionEnd)', b.hookEventOf({ ...base, phase: 'done' }) === 'Stop');
const pEnd = b.toOfficePayload({ ...base, phase: 'session_end' });
ok('OFF-001 CA-2: payload SessionEnd com reason session_end', pEnd && pEnd.hook_event_name === 'SessionEnd' && pEnd.reason === 'session_end', JSON.stringify(pEnd));
// CA-3: model real do chat — lê o globalState do Cline (plan/act)
const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
const os = await import('node:os');
const home = mkdtempSync(path.join(os.tmpdir(), 'off-home-'));
mkdirSync(path.join(home, '.cline', 'data'), { recursive: true });
const estado = (mode, plan, act) =>
  writeFileSync(
    path.join(home, '.cline', 'data', 'globalState.json'),
    JSON.stringify({
      mode,
      planModeApiProvider: plan.provider, planModeApiModelId: plan.model,
      actModeApiProvider: act.provider, actModeApiModelId: act.model,
    }),
  );
estado('plan', { provider: 'anthropic', model: 'claude-sonnet-4-6' }, { provider: 'openai-compatible', model: 'deepseek-v4-flash' });
ok('OFF-001 CA-3: plan → anthropic/claude-sonnet-4-6', b.clineChatModel(home) === 'anthropic/claude-sonnet-4-6', b.clineChatModel(home));
estado('act', { provider: 'anthropic', model: 'claude-sonnet-4-6' }, { provider: 'openai-compatible', model: 'deepseek-v4-flash' });
ok('OFF-001 CA-3: act → openai-compatible/deepseek-v4-flash', b.clineChatModel(home) === 'openai-compatible/deepseek-v4-flash', b.clineChatModel(home));
ok('OFF-001 CA-3: sem globalState → undefined', b.clineChatModel(path.join(home, 'nao-existe')) === undefined);
// CA-4: session_title curto (OFF-002: inclui a demanda quando `traceId` ≠ sessão)
ok('OFF-001 CA-4: session_title = <projeto> · <demanda>', pEnd && pEnd.session_title === 'alvo · DEMO-1', JSON.stringify(pEnd?.session_title));
const pLong = b.toOfficePayload({ ...base, phase: 'waiting', cwd: '/tmp/' + 'x'.repeat(200) });
ok('OFF-001 CA-4: session_title <= 80 chars', pLong && (pLong.session_title ?? '').length <= 80, String(pLong?.session_title?.length));
// CA-5: watchdog
ok('OFF-001 CA-5: inativo além do TTL → expires', b.watchdogExpired(0, 31 * 60_000) === true);
ok('OFF-001 CA-5: ainda dentro do TTL → não', b.watchdogExpired(0, 5 * 60_000) === false);
const wd = b.watchdogSessionEnd({ ...base, phase: 'done' });
ok('OFF-001 CA-5: watchdog gera session_end com o mesmo id', wd.phase === 'session_end' && wd.sessionId === base.sessionId && wd.traceId === base.traceId);
ok('OFF-001 CT-008 mutação: sem session_end no mapa → não vira SessionEnd', b.hookEventOf({ ...base, phase: 'done' }) !== 'SessionEnd');
const { rmSync } = await import('node:fs');
rmSync(home, { recursive: true, force: true });

// CA-5 (watchdog real): idleSessionEnds decide QUEM recebe session_end, uma vez.
{
  const wd = await import(path.join(RAIZ, 'dist', 'monitor', 'OfficeWatchdog.js'));
  const agora = Date.parse('2026-12-24T15:00:00.000Z');
  const ev = (sessionId, at, phase = 'done') => ({ v: 1, traceId: sessionId, agentId: 'chat@cline', parentId: null, squad: 'chat', persona: 'chat', phase, at, sessionId, cwd: '/tmp/affiliate-automation' });
  const sent = new Set();
  const eventos = [
    ev('sess-antiga', '2026-12-24T13:00:00.000Z'),               // 2h atrás → expira
    ev('sess-recente', '2026-12-24T14:50:00.000Z'),              // 10min → não
    ev('sess-ja-fechada', '2026-12-24T12:00:00.000Z', 'session_end'), // já acabou
  ];
  const ends = wd.idleSessionEnds(eventos, agora, 30 * 60_000, sent);
  ok('OFF-001 CA-5: watchdog pega só a sessão inativa', ends.length === 1 && ends[0].sessionId === 'sess-antiga', JSON.stringify(ends.map((e) => e.sessionId)));
  ok('OFF-001 CA-5: watchdog não pega recente nem já-fechada', !ends.some((e) => e.sessionId === 'sess-recente' || e.sessionId === 'sess-ja-fechada'));
  const deNovo = wd.idleSessionEnds(eventos, agora, 30 * 60_000, sent);
  ok('OFF-001 CA-5: watchdog envia uma vez (`sent`)', deNovo.length === 0, JSON.stringify(deNovo.map((e) => e.sessionId)));
}

// ── OFF-002: fidelidade — flow@ fora; etapa/demanda; auto; chat_<projeto>; subagente ────
{
  const base2 = { ...base, sessionId: 'b5e2d2be-833c-4f2d-bd3a-c447603931b6', traceId: '73736', cwd: '/home/sn-387116/Documents/IN' };
  // CA-1: flow@<traceId> não cria sessão nem vira erro
  const flowReadiness = { v: 1, traceId: 'readiness-2026-12-281718', agentId: 'flow@readiness-2026-12-281718', parentId: null, squad: 'validated', persona: 'validated', phase: 'done', at: new Date().toISOString(), actor: 'harness', cwd: '/home/sn-387116/Documents/affiliate-automation' };
  ok('OFF-002 CA-1: flow@ (transição) → null (não cria sessão)', b.toOfficePayload(flowReadiness) === null, JSON.stringify(b.toOfficePayload(flowReadiness)));
  const flowAlerta = { ...flowReadiness, traceId: base2.traceId, agentId: 'flow@73736', squad: 'code', persona: 'alerta:escrita-sem-spec', phase: 'error', error: 'escrita-sem-spec: escrita em produto', sessionId: base2.sessionId, cwd: base2.cwd };
  const pAlerta = b.toOfficePayload(flowAlerta);
  ok('OFF-002 CA-1: alerta → Notification policy_alert (não StopFailure)', pAlerta && pAlerta.hook_event_name === 'Notification' && pAlerta.notification_type === 'policy_alert', JSON.stringify(pAlerta));
  ok('OFF-002 CA-1: alerta não leva error_kind/is_interrupt', pAlerta && !pAlerta.error_kind && !pAlerta.is_interrupt, JSON.stringify(pAlerta));
  ok('OFF-002 CA-1: alerta usa a sessão real (não traceId)', pAlerta && pAlerta.session_id === base2.sessionId, JSON.stringify(pAlerta?.session_id));
  ok('OFF-002 CA-1: alerta descreve a regra em tool_detail', pAlerta && pAlerta.tool_detail?.description === 'alerta: escrita-sem-spec', JSON.stringify(pAlerta?.tool_detail));
  ok('OFF-002 CA-1: hookEventOf de flow@ nunca é StopFailure', b.hookEventOf(flowAlerta) === 'Notification');

  // CA-4: session_title com demanda
  const pMain = b.toOfficePayload({ ...base2, agentId: 'harness-orchestrator@kiro', persona: 'harness-orchestrator', squad: 'code', phase: 'testing', tool: 'shell', model: 'auto' });
  ok('OFF-002 CA-4: session_title = IN · 73736', pMain && pMain.session_title === 'IN · 73736', JSON.stringify(pMain?.session_title));
  ok('OFF-002 CA-5: model=auto omitido', pMain && pMain.model === undefined, JSON.stringify(pMain));

  // CA-5: model real mantido
  const pComModel = b.toOfficePayload({ ...base2, agentId: 'harness-orchestrator@kiro', squad: 'code', phase: 'testing', tool: 'shell', model: 'glm-5' });
  ok('OFF-002 CA-5: model real (glm-5) mantido', pComModel && pComModel.model === 'glm-5');

  // CA-6: chat sem sessionId → chat_<projeto>
  const pChat = b.toOfficePayload({ ...base, sessionId: undefined, traceId: 'chat', agentId: 'chat@cline', persona: 'chat', cwd: '/home/sn-387116/Documents/affiliate-automation' });
  ok('OFF-002 CA-6: chat sem sessão → chat_affiliate-automation', pChat && pChat.session_id === 'chat_affiliate-automation', JSON.stringify(pChat?.session_id));

  // CA-3/CA-10: subagente com tool_name=Agent, description=<demanda> · <etapa>, model real
  const pSub = b.toOfficePayload({ ...base2, agentId: 'code-reviewer@kiro', parentId: 'harness-orchestrator@kiro', persona: 'code-reviewer', squad: 'code', phase: 'thinking', model: 'qwen3-coder-next', handoff: { from: 'harness-orchestrator@kiro', to: 'code-reviewer@kiro', reason: 'delegação' } });
  ok('OFF-002 CA-3: subagente leva tool_name=Agent', pSub && pSub.tool_name === 'Agent', JSON.stringify(pSub));
  ok('OFF-002 CA-3: subagente description = 73736 · code', pSub && pSub.tool_detail?.description === '73736 · code', JSON.stringify(pSub?.tool_detail));
  ok('OFF-002 CA-3: subagente subagent_type = persona', pSub && pSub.tool_detail?.subagent_type === 'code-reviewer', JSON.stringify(pSub?.tool_detail));
  ok('OFF-002 CA-10: subagente leva model real', pSub && pSub.model === 'qwen3-coder-next', JSON.stringify(pSub?.model));
  // CA-8 (parte): fluxo@alertas do traceId=chat não gera description 'chat · ...'
  const pSubChat = b.toOfficePayload({ ...base2, traceId: 'chat', agentId: 'code-reviewer@kiro', parentId: 'chat@cline', persona: 'code-reviewer', squad: 'chat', phase: 'thinking', handoff: { from: 'chat@cline', to: 'code-reviewer@kiro', reason: 'delegação' } });
  ok('OFF-002 CA-3: sem demanda, description = etapa (não "chat · etapa")', pSubChat && pSubChat.tool_detail?.description === 'chat', JSON.stringify(pSubChat?.tool_detail));
}

// ── OFF-002 CA-7: `ai ops office state` (tabela + reprova fidelidade quebrada) ─────
{
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync: wf } = await import('node:fs');
  const os2 = await import('node:os');
  const CLI = path.join(RAIZ, 'dist', 'index.js');
  const tmp = path.join(os2.tmpdir(), `off-state-${process.pid}.json`);
  wf(tmp, JSON.stringify({ agents: [
    { key: 'claude-code:s1', kind: 'main', name: 'Guido', role: 'Claude Code', model: 'auto', state: 'working', projectName: 'IN', toolCount: 478, errorCount: 5 },
  ] }));
  const rodar = (args) => {
    try { return { code: 0, out: execFileSync(process.execPath, [CLI, 'ops', 'office', 'state', ...args], { encoding: 'utf8', stdio: 'pipe' }) }; }
    catch (err) { return { code: err.status ?? 1, out: String(err.stdout ?? '') + String(err.stderr ?? '') }; }
  };
  const quebrado = rodar(['--state', tmp]);
  ok('OFF-002 CA-7: fidelidade quebrada (Claude Code/errors) → exit 1', quebrado.code === 1, `code=${quebrado.code}`);
  ok('OFF-002 CA-7: tabela imprime name/role/model', /Guido/.test(quebrado.out) && /Claude Code/.test(quebrado.out) && /auto/.test(quebrado.out), quebrado.out.slice(0, 120));

  wf(tmp, JSON.stringify({ agents: [
    { key: 'harness:s1', kind: 'main', name: 'code', role: 'harness-orchestrator', model: 'glm-5', state: 'working', projectName: 'IN', currentTask: '73736 · code', toolCount: 10, errorCount: 0 },
  ] }));
  const fiel = rodar(['--state', tmp]);
  ok('OFF-002 CA-7: cenário fiel (etapa/agente, sem erro) → exit 0', fiel.code === 0, `code=${fiel.code} ${fiel.out.slice(0, 120)}`);
  const json = rodar(['--state', tmp, '--json']);
  ok('OFF-002 CA-7: --json traz agents+fidelity', /"fidelity"/.test(json.out) && /"agents"/.test(json.out), json.out.slice(0, 120));
  try { (await import('node:fs')).rmSync(tmp, { force: true }); } catch { /* ok */ }
}

// ── OFF-002 Fase 2: payload do adapter `harness` (agent_name/agent_role) ──────────
{
  const h = await import(path.join(RAIZ, 'dist', 'monitor', 'OfficeHarness.js'));
  const b2 = { ...base, sessionId: 'b5e2d2be', traceId: '73736', cwd: '/home/sn-387116/Documents/IN' };
  const pMainH = h.officeHarnessPayload({ ...b2, agentId: 'harness-orchestrator@kiro', persona: 'harness-orchestrator', squad: 'code', phase: 'testing', tool: 'shell', model: 'glm-5' });
  ok('OFF-002 harness CA-2: main agent_name = etapa (code)', pMainH && pMainH.agent_name === 'code', JSON.stringify(pMainH));
  ok('OFF-002 harness CA-2: main agent_role = persona', pMainH && pMainH.agent_role === 'harness-orchestrator');
  ok('OFF-002 harness CA-2: main model real mantido', pMainH && pMainH.model === 'glm-5');
  const pSubH = h.officeHarnessPayload({ ...b2, agentId: 'code-reviewer@kiro', parentId: 'harness-orchestrator@kiro', persona: 'code-reviewer', squad: 'code', phase: 'thinking', model: 'qwen3-coder-next', handoff: { from: 'harness-orchestrator@kiro', to: 'code-reviewer@kiro', reason: 'delegação' } });
  ok('OFF-002 harness CA-3: subagente agent_name = persona', pSubH && pSubH.agent_name === 'code-reviewer', JSON.stringify(pSubH));
  ok('OFF-002 harness CA-3: subagente detail = 73736 · code', pSubH && pSubH.tool_detail?.description === '73736 · code', JSON.stringify(pSubH?.tool_detail));
  ok('OFF-002 harness CA-1: flow@ transição → null', h.officeHarnessPayload({ v: 1, traceId: 'readiness-1', agentId: 'flow@readiness-1', parentId: null, squad: 'validated', persona: 'validated', phase: 'done', at: new Date().toISOString() }) === null);
  ok('OFF-002 harness CA-5: model=auto omitido', h.officeHarnessPayload({ ...b2, agentId: 'harness-orchestrator@kiro', persona: 'harness-orchestrator', squad: 'code', phase: 'testing', tool: 'shell', model: 'auto' })?.model === undefined);
}

// ── OFF-002 T-13: segmento `harness` (marcador síncrono no config do office) ────────
{
  const { mkdtempSync: mkd, mkdirSync: mkd2, writeFileSync: wf2, readFileSync: rf2 } = await import('node:fs');
  const os3 = await import('node:os');
  const home = mkd(path.join(os3.tmpdir(), 'off-marker-'));
  mkd2(path.join(home), { recursive: true });
  wf2(path.join(home, 'config.json'), JSON.stringify({ version: 1, host: '127.0.0.1', port: 4399, token: 'a'.repeat(48) }), 'utf8');
  const prevHome = process.env.AGENT_OFFICE_HOME;
  process.env.AGENT_OFFICE_HOME = home;
  try {
    ok('OFF-002 T-13: sem marcador → officeHasHarnessAdapter false', b.officeHasHarnessAdapter() === false);
    ok('OFF-002 T-13: sem marcador → segmento claude-code (sem env)', b.officeProviderSegment() === 'claude-code', b.officeProviderSegment());
    b.markOfficeHarnessAdapter(true);
    ok('OFF-002 T-13: marcar → officeHasHarnessAdapter true', b.officeHasHarnessAdapter() === true);
    ok('OFF-002 T-13: marcado → segmento harness', b.officeProviderSegment() === 'harness');
    ok('OFF-002 T-13: config preserva token/porta', (() => { const c = JSON.parse(rf2(path.join(home, 'config.json'), 'utf8')); return c.token === 'a'.repeat(48) && c.port === 4399 && c.harness === true; })());
    b.markOfficeHarnessAdapter(false);
    ok('OFF-002 T-13: desmarcar → volta false', b.officeHasHarnessAdapter() === false);
  } finally {
    if (prevHome === undefined) delete process.env.AGENT_OFFICE_HOME;
    else process.env.AGENT_OFFICE_HOME = prevHome;
  }
}

if (falhas.length === 0) {
  console.log('\ncheck-office-bridge: tudo ok');
  process.exit(0);
}
console.error('  FAIL office-bridge:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
