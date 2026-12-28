/**
 * adapter.mjs — adapter `harness` para o `agent-office-3d` (OFF-002, Fase 2).
 *
 * O adapter `claude-code` do office não aceita `agent_name`/`agent_role` (regra do
 * vendor: "do not set agentName/agentRole for real events") e só lê
 * `tool_detail.description` com `tool_name ∈ {Agent,Task}`. Este adapter recebe o
 * payload `harness` (já sanitizado pelo `OfficeBridge`/`OfficeHarness`) e o
 * converte em `NormalizedEvent` COM `agentName`/`agentRole`/`detail`/`model`.
 *
 * Segue o contrato do vendor (`docs/adapters.md`): valida tudo, devolve [] para o
 * que não entende, nunca lança. `source: 'simulator'` → `simulated: true`.
 */

const RE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const RE_EVENT = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Mapa do evento do harness → `NormalizedEventKind` do office. */
const EVENT_MAP = {
  'session.start': 'session.start',
  'session.end': 'session.end',
  'prompt.submit': 'prompt.submit',
  'tool.start': 'tool.start',
  'tool.end': 'tool.end',
  'tool.error': 'tool.error',
  'permission.request': 'permission.request',
  'permission.denied': 'permission.denied',
  notification: 'notification',
  'turn.stop': 'turn.stop',
  'turn.error': 'turn.error',
  'subagent.start': 'subagent.start',
  'subagent.stop': 'subagent.stop',
  compact: 'compact',
  'task.created': 'task.created',
  'task.completed': 'task.completed',
};

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** String limpa: corta, remove controle/bidi, colapsa espaço. */
export function clean(v, max) {
  if (typeof v !== 'string') return undefined;
  const s = v
    .slice(0, max * 4)
    .replace(/[\u0000-\u001f\u007f-\u009f\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return undefined;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Converte o envelope `harness` em `NormalizedEvent[]` (0 ou 1 evento).
 * Nunca lança; devolve [] para qualquer coisa que não entende.
 */
export function normalizeHarness(body, receivedAt) {
  try {
    if (!isObj(body) || body.v !== 1) return [];
    if (body.source !== 'hook' && body.source !== 'simulator') return [];
    if (!isObj(body.payload)) return [];

    const now = Number.isFinite(receivedAt) ? receivedAt : Date.now();
    const rawTs = body.ts;
    const ts = typeof rawTs === 'number' && Number.isFinite(rawTs) && Math.abs(rawTs - now) <= 86_400_000 ? rawTs : now;

    const p = body.payload;
    const hook = String(p.hook_event_name ?? '');
    if (!RE_EVENT.test(hook)) return [];
    const kind = EVENT_MAP[hook] ?? EVENT_MAP[hook.toLowerCase()];
    if (!kind) return [];

    const sessionId = typeof p.session_id === 'string' && RE_ID.test(p.session_id) ? p.session_id : undefined;
    if (!sessionId) return [];

    const ev = { provider: 'harness', kind, ts, sessionId };

    if (typeof p.agent_id === 'string' && RE_ID.test(p.agent_id)) ev.agentId = p.agent_id;

    const agentType = clean(p.agent_type, 64);
    if (agentType && ev.agentId) ev.agentType = agentType;

    const agentName = clean(p.agent_name, 64);
    if (agentName) ev.agentName = agentName;
    const agentRole = clean(p.agent_role, 64);
    if (agentRole) ev.agentRole = agentRole;

    const cwd = clean(p.cwd, 1024);
    if (cwd) {
      ev.projectPath = cwd;
      const base = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      const nm = clean(base, 80);
      if (nm) ev.projectName = nm;
    }

    const toolName = clean(p.tool_name, 128);
    if (toolName) ev.toolName = toolName;
    const toolUseId = typeof p.tool_use_id === 'string' && RE_ID.test(p.tool_use_id) ? p.tool_use_id : undefined;
    if (toolUseId) ev.toolUseId = toolUseId;

    const reason = clean(p.reason, 40);
    if (reason) ev.reason = reason;
    const notificationType = clean(p.notification_type, 64);
    if (notificationType) ev.notificationType = notificationType;
    const errorKind = clean(p.error_kind, 40);
    if (errorKind) ev.errorKind = errorKind;
    if (typeof p.is_interrupt === 'boolean') ev.isInterrupt = p.is_interrupt;

    const model = clean(p.model, 100);
    if (model) ev.model = model;
    const title = clean(p.session_title, 80);
    if (title) ev.sessionTitle = title;

    if (isObj(p.tool_detail)) {
      const d = p.tool_detail;
      const desc = clean(d.description, 120);
      if (desc) ev.detail = desc;
      const sub = clean(d.subagent_type, 64);
      if (sub) ev.subagentType = sub;
      if (!ev.detail) {
        const file = clean(d.file, 120);
        if (file) ev.detail = file.replace(/^.*[\\/]/, '');
      }
    }

    if (body.source === 'simulator') ev.simulated = true;
    return [ev];
  } catch {
    return [];
  }
}

/** Descriptor `ProviderAdapter` para o `startServer({ adapters })`. */
export const harnessAdapter = {
  id: 'harness',
  displayName: 'AI Harness',
  implemented: true,
  normalize: normalizeHarness,
};
