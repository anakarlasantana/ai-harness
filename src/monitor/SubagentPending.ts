import type { AgentEvent } from '../core/AgentEvent.js';

/**
 * SubagentPending — fecha subagentes que "ficaram pendentes" (OFF-002 CA-9).
 *
 * PROBLEMA medido (28/12): o Kiro tem o `ToolResult` do `subagent`, mas o hook
 * `postToolUse` do Kiro não dispara para essa ferramenta — o harness nunca grava
 * `done` para o subagente. O office o mantém `working`/`unknown` por até 3 h.
 *
 * SOLUÇÃO: quando o PAI termina o turno (`agent_end`) ou segue para a próxima
 * `tool_call`, os subagentes daquela delegação (eventos com `parentId`+`handoff`
 * que não têm `done`/`error` depois) recebem um `done` sintético.
 *
 * Puro para ser testável sem rede: `pendingSubagents(events, sessao)` devolve os
 * eventos filhos que ainda não concluíram; `subagentDoneEvent(child, at)` monta o
 * `done` correspondente (mantém `parentId`/`handoff` para o `SubagentStop`).
 */

function agentKeyOf(e: AgentEvent): string {
  return String(e.agentId ?? '').trim();
}

/** O evento é uma delegação (filho)? */
function isDelegation(e: AgentEvent): boolean {
  return Boolean(e.parentId && e.handoff);
}

/**
 * Subagentes PENDENTES de uma sessão (ou de todas, sem `sessao`): para cada
 * `agentId` de delegado, olha o último evento; se o último NÃO é `done`/`error`
 * (i.e. ficou em `thinking`/`waiting`/`reading`…), ele está pendente.
 */
export function pendingSubagents(events: AgentEvent[], sessao?: string): AgentEvent[] {
  const ultimo = new Map<string, AgentEvent>();
  for (const e of events) {
    if (!isDelegation(e)) continue;
    if (sessao && String(e.sessionId ?? '') !== sessao) continue;
    const key = agentKeyOf(e);
    if (!key) continue;
    ultimo.set(key, e);
  }
  const pendentes: AgentEvent[] = [];
  for (const e of ultimo.values()) {
    if (e.phase === 'done' || e.phase === 'error') continue;
    pendentes.push(e);
  }
  return pendentes;
}

/** O evento sintético `done` do subagente (mantém parentId/handoff → `SubagentStop`). */
export function subagentDoneEvent(child: AgentEvent, at: string = new Date().toISOString()): AgentEvent {
  return { ...child, phase: 'done', at };
}
