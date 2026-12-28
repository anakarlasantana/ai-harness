import type { AgentEvent } from '../core/AgentEvent.js';
import { isMetaAgent, policyAlertOf } from './OfficeMeta.js';

/**
 * OfficeHarness — payload do adapter `harness` (OFF-002 Fase 2, 2A).
 *
 * O adapter `harness` (bundle `vendor/agent-office-3d/dist-server/harness-server.mjs`)
 * aceita `agent_name`/`agent_role` (que o adapter `claude-code` do vendor recusa
 * para eventos reais). Aqui o `AgentEvent` vira o payload com os campos que fazem
 * o escritório mostrar a **etapa** (main) e a **persona** (subagente) no nome.
 *
 * Genérico e puro (testável sem rede). A ponte usa este payload quando o office
 * anuncia `provider=harness`; senão, cai no adapter `claude-code`.
 */
export interface HarnessPayload {
  hook_event_name: string;
  session_id: string;
  agent_id?: string;
  agent_name?: string;
  agent_role?: string;
  agent_type?: string;
  tool_name?: string;
  tool_detail?: Record<string, string>;
  model?: string;
  session_title?: string;
  cwd?: string;
  error_kind?: string;
  reason?: string;
  notification_type?: string;
}

/** Sanitiza um id para o charset do adapter (`^[A-Za-z0-9_-]{1,128}$`). */
function idOf(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 128);
  return s || undefined;
}

function baseOf(p: string | undefined): string | undefined {
  if (typeof p !== 'string' || !p.trim()) return undefined;
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  const base = parts[parts.length - 1];
  return base && base.length <= 120 ? base : undefined;
}

/** `hook_event_name` do adapter harness (nomes próprios, não Claude Code). */
function harnessEventOf(event: AgentEvent): string {
  if (event.phase === 'session_end') return 'session.end';
  if (event.phase === 'done') return 'turn.stop';
  if (event.phase === 'error') return event.tool ? 'tool.error' : 'turn.error';
  if (event.phase === 'waiting') return 'session.start';
  if (event.tool) return 'tool.start';
  if (event.phase === 'thinking') return 'prompt.submit';
  return 'tool.start';
}

/** O evento do harness → payload `harness` (com `agent_name`/`agent_role`). */
export function officeHarnessPayload(event: AgentEvent): HarnessPayload | null {
  if (!event || typeof event !== 'object') return null;

  // meta-agente: alerta → notification policy_alert; transição → null (não é sessão)
  if (isMetaAgent(event.agentId)) {
    const regra = policyAlertOf(event.persona);
    const sid = idOf(event.sessionId ?? event.traceId);
    if (!regra || !sid) return null;
    return {
      hook_event_name: 'notification',
      session_id: sid,
      notification_type: 'policy_alert',
      reason: 'policy_alert',
      tool_detail: { description: `alerta: ${regra}`.slice(0, 120) },
    };
  }

  let sessionId = idOf(event.sessionId ?? event.traceId);
  if (!sessionId) return null;
  if (sessionId === 'chat') {
    const proj = idOf(baseOf(event.cwd) ?? '');
    sessionId = proj ? `chat_${proj}`.slice(0, 128) : 'chat';
  }

  const isDelegation = Boolean(event.parentId && event.handoff);
  const hook_event_name = isDelegation ? (event.phase === 'done' || event.phase === 'error' ? 'subagent.stop' : 'subagent.start') : harnessEventOf(event);

  const etapa = String(event.squad ?? '').trim();
  const persona = String(event.persona ?? '').trim();
  const demanda = String(event.traceId ?? '').trim();
  const titulo = baseOf(event.cwd);

  const out: HarnessPayload = { hook_event_name, session_id: sessionId };
  if (typeof event.cwd === 'string' && event.cwd) out.cwd = event.cwd.slice(0, 1024);
  if (titulo) out.session_title = (titulo + (demanda && demanda !== event.sessionId && demanda !== 'chat' ? ` · ${demanda}` : '')).slice(0, 80);

  if (isDelegation) {
    const aid = idOf(event.agentId);
    if (aid) out.agent_id = aid;
    if (persona) {
      out.agent_type = persona.slice(0, 64);
      out.agent_name = persona.slice(0, 64); // subagente = persona
      out.agent_role = persona.slice(0, 64);
    }
    const rotulo = [demanda && demanda !== 'chat' ? demanda : '', etapa].filter(Boolean).join(' · ') || String(event.handoff?.reason ?? '');
    if (rotulo) out.tool_detail = { description: rotulo.slice(0, 120), ...(persona ? { subagent_type: persona.slice(0, 64) } : {}) };
  } else {
    // main = etapa (o nome que o office mostra) e persona como role
    if (etapa) out.agent_name = etapa.slice(0, 64);
    if (persona) out.agent_role = persona.slice(0, 64);
  }

  if (event.tool) out.tool_name = String(event.tool).slice(0, 128).replace(/[^A-Za-z0-9_.:-]/g, '_');
  if (typeof event.model === 'string' && event.model && event.model !== 'chat' && event.model !== 'auto') out.model = event.model.slice(0, 100);
  if (event.phase === 'error' && event.error && /interrupt|abort/i.test(event.error)) out.reason = 'interrupt';

  return out;
}
