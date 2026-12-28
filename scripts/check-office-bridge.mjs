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
// CA-4: session_title curto
ok('OFF-001 CA-4: session_title = basename(cwd)', pEnd && pEnd.session_title === 'alvo', JSON.stringify(pEnd?.session_title));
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

if (falhas.length === 0) {
  console.log('\ncheck-office-bridge: tudo ok');
  process.exit(0);
}
console.error('  FAIL office-bridge:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
