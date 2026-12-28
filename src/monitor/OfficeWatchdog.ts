import type { AgentEvent } from '../core/AgentEvent.js';
import {
  DEFAULT_OFFICE_IDLE_SESSION_MS,
  sendOfficeEvent,
  watchdogExpired,
  watchdogSessionEnd,
} from './OfficeBridge.js';

/**
 * OfficeWatchdog — fecha no escritório 3D as sessões que ficaram sem eventos
 * (OFF-001).
 *
 * PROBLEMA: o office só tira o agente com `SessionEnd` (→ disconnected →
 * remove). Se o chat/CLI morre sem avisar (kill, terminal fechado, Cline sem
 * `SessionShutdown`), o avatar fica `available` até `inactiveRemoveMs` (3h).
 *
 * SOLUÇÃO: para cada sessão (keys do `sessionId`) cujo ÚLTIMO evento tem mais de
 * `ttlMs` e que ainda não recebeu `session_end`, emitir um `session_end`
 * (o `OfficeBridge` manda `SessionEnd`). Once per session (`sent` set).
 *
 * Puro para ser testável: `idleSessionEnds(events, now, ttlMs, sent)` devolve
 * os eventos sintéticos a emitir; o chamador leva o `sent` entre os ticks.
 */

/** Chave de sessão para o watchdog: o `sessionId` (ou `traceId` como fallback). */
function sessionKeyOf(e: AgentEvent): string | undefined {
  const s = (e.sessionId ?? e.traceId ?? '').toString().trim();
  return s || undefined;
}

/**
 * Sessões inativas que devem receber `session_end` agora.
 * - pega o último evento de cada sessão (pelo campo `at`/ordem do log);
 * - ignora sessão que já tem `phase === 'session_end'` no último evento;
 * - devolve um evento `session_end` por sessão (com o `sessionId`/`traceId`).
 */
export function idleSessionEnds(
  events: AgentEvent[],
  now: number,
  ttlMs: number = DEFAULT_OFFICE_IDLE_SESSION_MS,
  sent: Set<string> = new Set(),
): AgentEvent[] {
  const ultimo = new Map<string, AgentEvent>();
  for (const e of events) {
    const key = sessionKeyOf(e);
    if (!key) continue;
    const prev = ultimo.get(key);
    const at = Date.parse(e.at);
    const prevAt = prev ? Date.parse(prev.at) : -Infinity;
    if (!prev || at >= prevAt) ultimo.set(key, e);
  }

  const out: AgentEvent[] = [];
  for (const [key, e] of ultimo) {
    if (sent.has(key)) continue;
    if (e.phase === 'session_end') continue;
    const lastMs = Date.parse(e.at);
    if (!Number.isFinite(lastMs)) continue;
    if (!watchdogExpired(lastMs, now, ttlMs)) continue;
    sent.add(key);
    out.push(watchdogSessionEnd(e));
  }
  return out;
}

/** Emissão ao office (best-effort). Devolve quantos enviou. */
export function runOfficeWatchdog(
  events: AgentEvent[],
  options: { now?: number; ttlMs?: number; sent?: Set<string> } = {},
): number {
  const ends = idleSessionEnds(
    events,
    options.now ?? Date.now(),
    options.ttlMs ?? Number(process.env.HARNESS_OFFICE_IDLE_SESSION_MS ?? DEFAULT_OFFICE_IDLE_SESSION_MS),
    options.sent ?? new Set<string>(),
  );
  for (const ev of ends) sendOfficeEvent(ev);
  return ends.length;
}
