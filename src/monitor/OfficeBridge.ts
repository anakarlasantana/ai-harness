import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import type { AgentEvent } from '../core/AgentEvent.js';
import { isMetaAgent, policyAlertOf } from './OfficeMeta.js';
import { officeHarnessPayload } from './OfficeHarness.js';

/**
 * OfficeBridge — ponte do monitor do harness para o serviço `agent-office-3d`.
 *
 * POR QUE existe: o `agent-office-3d` (vitormenoli/agent-office-3d) é um
 * serviço local em `127.0.0.1:4317` que lê eventos no formato do Claude Code e
 * só tem adapter implementado para `claude-code`. O harness emite outro contrato
 * (`AgentEvent`, v:1). Aqui o `AgentEvent` é TRADUZIDO para o payload que o
 * adapter do Claude Code aceita e enviado por `POST /api/events/claude-code`.
 *
 * REGRAS (as mesmas do hook oficial do agent-office-3d):
 *   - fire-and-forget: nunca bloqueia nem derruba o hook do harness;
 *   - nunca envia prompt, texto de comando, conteúdo de arquivo ou erro bruto;
 *   - sem config/sem serviço → não faz nada (silencioso);
 *   - `AGENT_OFFICE_DISABLED=1` ou `HARNESS_OFFICE_DISABLED=1` desligam.
 *
 * Config: `$AGENT_OFFICE_HOME/config.json` ou `~/.agent-office-3d/config.json`
 * com `{ port, token }`. `AGENT_OFFICE_PORT` sobrescreve a porta.
 */

export const OFFICE_TOKEN_HEADER = 'x-agent-office-token';
export const OFFICE_PROVIDER_SEGMENT = 'claude-code';
export const DEFAULT_OFFICE_PORT = 4317;

const POST_TIMEOUT_MS = 1500;
const MAX_BODY_BYTES = 64 * 1024;

/** Charset aceito pelo adapter (session_id/agent_id): `^[A-Za-z0-9_-]{1,128}$`. */
const RE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Normaliza uma string para o charset de id do adapter: `.`, `@`, `:` e o resto
 * viram `_`; trunca em 128; vazio vira undefined.
 */
export function officeIdOf(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return s.length > 0 && RE_ID.test(s) ? s : undefined;
}

export interface OfficeConfig {
  port: number;
  token: string;
}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Caminho do config do agent-office-3d (usado pelo `office:setup`/diagnóstico). */
export function officeConfigPath(): string {
  const home = process.env.AGENT_OFFICE_HOME?.trim();
  return home
    ? path.join(path.resolve(home), 'config.json')
    : path.join(os.homedir(), '.agent-office-3d', 'config.json');
}

/** Lê a config do agent-office-3d (porta + token); null quando não existe/é inválida. */
export function loadOfficeConfig(): OfficeConfig | null {
  const file = officeConfigPath();
  const cfg = readJsonFile(file);
  if (!isPlainObject(cfg)) return null;
  if (typeof cfg.token !== 'string' || !/^[a-f0-9]{32,128}$/.test(cfg.token)) return null;
  let port =
    Number.isInteger(cfg.port) && (cfg.port as number) > 0 && (cfg.port as number) < 65536
      ? (cfg.port as number)
      : DEFAULT_OFFICE_PORT;
  const envPort = Number(process.env.AGENT_OFFICE_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) port = envPort;
  return { port, token: cfg.token };
}

/** URL base do office (`http://127.0.0.1:<porta>`), lida da config. */
export function officeUrl(cfg: OfficeConfig | null = loadOfficeConfig()): string {
  const port = cfg?.port ?? DEFAULT_OFFICE_PORT;
  return `http://127.0.0.1:${port}`;
}

/** `file` curto para o `tool_detail.file` (só o basename; nunca caminho completo). */
function basenameOf(p: string | undefined): string | undefined {
  if (typeof p !== 'string' || !p.trim()) return undefined;
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  const base = parts[parts.length - 1];
  return base && base.length <= 120 ? base : undefined;
}

/** Categoriza um erro do harness numa `error_kind` curta (nunca o texto bruto). */
export function errorKindOf(error: string | undefined): string {
  const e = String(error ?? '').slice(0, 4000);
  if (/interrupt|aborted|cancell?ed by (the )?user/i.test(e)) return 'interrupted';
  if (/timed? ?out|timeout|ETIMEDOUT|deadline exceeded/i.test(e)) return 'timeout';
  if (/does not exist|not found|no such file|ENOENT|cannot find/i.test(e)) return 'not_found';
  if (/permission|EACCES|EPERM|forbidden|unauthori[sz]ed|denied/i.test(e)) return 'permission';
  if (/invalid|validation|malformed|required|expected|unexpected|parse error/i.test(e)) return 'invalid_input';
  return 'other';
}

/**
 * Fase do harness → `hook_event_name` do Claude Code.
 *
 * - `waiting` (início de sessão) → SessionStart
 * - `thinking` sem ferramenta (prompt) → UserPromptSubmit
 * - `thinking`/`reading`/`writing`/`testing`/`reviewing`/`reporting` com `tool` → PreToolUse
 * - `done` → Stop (fim de TURNO — o agente fica no escritório)
 * - `session_end` → SessionEnd (fim de SESSÃO — o agente SAI do escritório)
 * - `error` → PostToolUseFailure (se veio de ferramenta) ou StopFailure
 */
export function hookEventOf(event: AgentEvent): string {
  // OFF-002: meta-agente (`flow@*`) nunca vira erro de turno/ferramenta no office.
  if (isMetaAgent(event.agentId)) return 'Notification';
  if (event.phase === 'session_end') return 'SessionEnd';
  if (event.phase === 'error') return event.tool ? 'PostToolUseFailure' : 'StopFailure';
  if (event.phase === 'done') return 'Stop';
  if (event.phase === 'waiting') return 'SessionStart';
  if (event.tool) return 'PreToolUse';
  if (event.phase === 'thinking') return 'UserPromptSubmit';
  return 'PreToolUse';
}

export interface OfficePayload {
  hook_event_name: string;
  session_id: string;
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  tool_name?: string;
  tool_use_id?: string;
  source?: string;
  reason?: string;
  model?: string;
  error_kind?: string;
  is_interrupt?: boolean;
  session_title?: string;
  tool_detail?: Record<string, string>;
  notification_type?: string;
}

/** Título curto da sessão: `<projeto> · <demanda>` quando há demanda (OFF-002); ≤ 80 chars. */
function sessionTitleOf(event: AgentEvent): string | undefined {
  const projeto = basenameOf(event.cwd);
  if (!projeto) return undefined;
  const trace = String(event.traceId ?? '').trim();
  const sessao = String(event.sessionId ?? '').trim();
  // Só mostra a "demanda" quando ela é diferente da sessão (e não o genérico `chat`).
  const demanda = trace && trace !== sessao && trace !== 'chat' ? trace : '';
  return (demanda ? `${projeto} · ${demanda}` : projeto).slice(0, 80);
}

/**
 * Traduz um `AgentEvent` para o payload do adapter Claude Code do agent-office-3d.
 * Devolve null quando não há `session_id` válido (nada a enviar) — e também para os
 * meta-agentes de fluxo (`flow@*`) sem alerta: eles NÃO são sessão (OFF-002 CA-1).
 *
 * A delegação (evento filho com `parentId` e `handoff`) vira `SubagentStart`/
 * `SubagentStop`, com `agent_id` = id do filho e `agent_type` = persona.
 */
export function toOfficePayload(event: AgentEvent): OfficePayload | null {
  if (!event || typeof event !== 'object') return null;

  // OFF-002 CA-1: meta-agente (`flow@<traceId>`) nunca cria sessão nem erro.
  // Alerta de política (`alerta:`) vira `Notification policy_alert` (aviso, sem contagem de erro).
  if (isMetaAgent(event.agentId)) {
    const regra = policyAlertOf(event.persona);
    if (!regra) return null; // transição de etapa (validated/approved) não vai ao office
    const sid = officeIdOf(event.sessionId ?? event.traceId);
    if (!sid) return null;
    const alerta: OfficePayload = {
      hook_event_name: 'Notification',
      session_id: sid,
      notification_type: 'policy_alert',
      reason: 'policy_alert',
      tool_detail: { description: `alerta: ${regra}`.slice(0, 120) },
    };
    if (typeof event.cwd === 'string' && event.cwd) alerta.cwd = event.cwd.slice(0, 1024);
    const tituloAlerta = sessionTitleOf(event);
    if (tituloAlerta) alerta.session_title = tituloAlerta;
    return alerta;
  }

  // OFF-002 CA-6: chat sem `sessionId` cai em `traceId='chat'`; usar `chat_<projeto>`
  // (nunca uma sessão `'chat'` global compartilhada entre projetos).
  const rawSid = event.sessionId ?? event.traceId;
  let sessionId = officeIdOf(rawSid);
  if (!sessionId) return null;
  if (sessionId === 'chat') {
    const proj = officeIdOf(basenameOf(event.cwd) ?? '');
    sessionId = proj ? `chat_${proj}`.slice(0, 128) : 'chat';
  }

  const isDelegation = Boolean(event.parentId && event.handoff);
  const hook_event_name = isDelegation
    ? event.phase === 'done' || event.phase === 'error'
      ? 'SubagentStop'
      : 'SubagentStart'
    : hookEventOf(event);

  const out: OfficePayload = { hook_event_name, session_id: sessionId };

  if (typeof event.cwd === 'string' && event.cwd) out.cwd = event.cwd.slice(0, 1024);

  if (isDelegation) {
    const agentId = officeIdOf(event.agentId);
    if (agentId) out.agent_id = agentId;
    const agentType = String(event.persona ?? '').slice(0, 64);
    if (agentType) out.agent_type = agentType;
    // OFF-002 CA-3/CA-10: o adapter só lê `tool_detail.description`/`subagent_type`
    // com `tool_name ∈ {Agent, Task}` — manda `Agent` para o `currentTask` aparecer.
    out.tool_name = 'Agent';
  }

  // `tool_name` só faz sentido em eventos de ferramenta.
  if (/^(PreToolUse|PostToolUse|PostToolUseFailure)$/.test(hook_event_name)) {
    const tool =
      typeof event.tool === 'string' ? event.tool.slice(0, 128).replace(/[^A-Za-z0-9_.:-]/g, '_') : '';
    if (tool) out.tool_name = tool;
  }

  if (event.phase === 'error') {
    out.error_kind = errorKindOf(event.error);
    if (event.error && /interrupt|abort/i.test(event.error)) out.is_interrupt = true;
  }
  if (hook_event_name === 'SessionStart') out.source = 'startup';
  if (hook_event_name === 'Stop' || hook_event_name === 'SubagentStop') out.reason = 'done';
  if (hook_event_name === 'SessionEnd') out.reason = 'session_end';
  // OFF-001: model real do chat (o hook do Cline grava 'chat' quando o payload
  // não traz modelo; o `model` do evento, quando real, é enviado).
  // OFF-002 CA-5: `auto` (Kiro escolhe o modelo) não é exibido como se fosse modelo.
  if (typeof event.model === 'string' && event.model && event.model !== 'chat' && event.model !== 'auto') {
    out.model = event.model.slice(0, 100);
  }
  // OFF-002 CA-4: título curto da sessão = `<projeto> · <demanda>` (≤ 80).
  const titulo = sessionTitleOf(event);
  if (titulo) out.session_title = titulo;

  if (typeof event.evidence === 'string' && event.evidence) {
    const file = basenameOf(event.evidence);
    if (file) out.tool_detail = { file };
  }
  if (isDelegation) {
    // OFF-002 CA-3/CA-10: `currentTask` = `<demanda> · <etapa>` (e o motivo do handoff).
    const demanda = String(event.traceId ?? '').trim();
    const etapa = String(event.squad ?? '').trim();
    const rotulo = [demanda && demanda !== 'chat' ? demanda : '', etapa].filter(Boolean).join(' · ');
    const motivo = String(event.handoff?.reason ?? '').slice(0, 100);
    const desc = (rotulo || motivo).slice(0, 120);
    if (desc) out.tool_detail = { ...(out.tool_detail ?? {}), description: desc };
    if (event.persona) out.tool_detail = { ...out.tool_detail, subagent_type: String(event.persona).slice(0, 64) };
  }

  return out;
}

/** Corpo do envelope POSTado (`{ v:1, source:'hook', ts, payload }`). */
export function toOfficeEnvelope(event: AgentEvent, now = Date.now()): Record<string, unknown> | null {
  const payload = toOfficePayload(event);
  if (!payload) return null;
  return { v: 1, source: 'hook', ts: now, payload };
}

/** A ponte está ligada por ambiente? (`HARNESS_OFFICE_DISABLED` / `AGENT_OFFICE_DISABLED`) */
export function officeBridgeEnabled(): boolean {
  return process.env.HARNESS_OFFICE_DISABLED !== '1' && process.env.AGENT_OFFICE_DISABLED !== '1';
}

// ── OFF-002 T-13: segmento do POST — `harness` quando o office anuncia o adapter ──

/**
 * O config do office tem o marcador `harness: true`? (gravado por `office:setup`
 * e por `OfficeService` ao subir o `harness-server.mjs`). Leitura SÍNCRONA: o
 * `ai ops hook` é um processo curto e não espera a sondagem assíncrona.
 */
export function officeHasHarnessAdapter(): boolean {
  const cfg = readJsonFile(officeConfigPath());
  return isPlainObject(cfg) && cfg.harness === true;
}

/** Marca/desmarca o config do office com `harness: true` (aditivo; o vendor ignora). */
export function markOfficeHarnessAdapter(on: boolean): void {
  const file = officeConfigPath();
  const cfg = readJsonFile(file);
  if (!isPlainObject(cfg)) return;
  try {
    const next = { ...cfg, ...(on ? { harness: true } : {}) } as Record<string, unknown>;
    if (!on) delete next.harness;
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch {
    // best-effort: não é crítico
  }
}

let providerSegmentCache: string | null = null;
let providerProbeStarted = false;

/** `/api/health` do office → lista de `providers` (best-effort; [] se não responder). */
function fetchOfficeProviders(port: number): Promise<string[]> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string[]): void => {
      if (done) return;
      done = true;
      resolve(v);
    };
    try {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/health', method: 'GET', agent: false }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { providers?: unknown };
            finish(Array.isArray(j?.providers) ? j.providers.filter((x): x is string => typeof x === 'string') : []);
          } catch {
            finish([]);
          }
        });
        res.on('error', () => finish([]));
      });
      req.setTimeout(600, () => { req.destroy(); finish([]); });
      req.on('error', () => finish([]));
      req.end();
    } catch {
      finish([]);
    }
  });
}

/**
 * Segmento do POST: `harness` quando o office anuncia o adapter (o `harness-server`
 * bundle, OFF-002 2A), senão `claude-code`. `HARNESS_OFFICE_PROVIDER` força.
 * Síncrono (usa cache); a primeira chamada dispara a sondagem em background.
 */
export function officeProviderSegment(): string {
  const env = process.env.HARNESS_OFFICE_PROVIDER?.trim();
  if (env) return env;
  // 1. Marcador síncrono no config (o `office:setup`/`OfficeService` grava ao subir o
  //    harness-server): funciona no processo curto do `ai ops hook`.
  if (officeHasHarnessAdapter()) return 'harness';
  // 2. Cache da sondagem desta sessão de processo.
  if (providerSegmentCache) return providerSegmentCache;
  if (!providerProbeStarted) {
    providerProbeStarted = true;
    const cfg = loadOfficeConfig();
    if (cfg) {
      void fetchOfficeProviders(cfg.port).then((provs) => {
        providerSegmentCache = provs.includes('harness') ? 'harness' : OFFICE_PROVIDER_SEGMENT;
      }).catch(() => undefined);
    }
  }
  return providerSegmentCache ?? OFFICE_PROVIDER_SEGMENT;
}

/** Envelope do adapter `harness` (quando o segmento é `harness`). */
export function toHarnessEnvelope(event: AgentEvent, now = Date.now()): Record<string, unknown> | null {
  const payload = officeHarnessPayload(event);
  if (!payload) return null;
  return { v: 1, source: 'hook', ts: now, payload };
}

/**
 * Envia um evento do harness ao agent-office-3d. Fire-and-forget: retorna
 * imediatamente; o socket é `unref()` (não segura o processo) e todo erro é
 * engolido. Devolve false se não há config, a ponte está desligada ou o evento
 * não tem id válido.
 */
export function sendOfficeEvent(event: AgentEvent, now = Date.now()): boolean {
  if (!officeBridgeEnabled()) return false;
  const cfg = loadOfficeConfig();
  if (!cfg) return false;
  const segment = officeProviderSegment();
  const envelope = segment === 'harness' ? toHarnessEnvelope(event, now) : toOfficeEnvelope(event, now);
  if (!envelope) return false;

  try {
    const body = Buffer.from(JSON.stringify(envelope), 'utf8');
    if (body.length > MAX_BODY_BYTES) return false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: cfg.port,
        path: `/api/events/${segment}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': body.length,
          [OFFICE_TOKEN_HEADER]: cfg.token,
        },
        agent: false,
      },
      (res) => {
        res.resume();
        res.on('error', () => undefined);
      },
    );
    req.setTimeout(POST_TIMEOUT_MS, () => req.destroy());
    req.on('error', () => undefined);
    req.on('socket', (s) => {
      try {
        s.unref();
      } catch {
        // socket já fechado
      }
    });
    req.end(body);
    return true;
  } catch {
    return false;
  }
}

/**
 * Consulta o `/api/health` do office (para o `ai ops dashboard` decidir se
 * redireciona a home). Resolve true/false em até `timeoutMs`; nunca rejeita.
 */
export function officeHealthy(timeoutMs = 600): Promise<boolean> {
  const cfg = loadOfficeConfig();
  if (!cfg) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const req = http.request(
        { host: '127.0.0.1', port: cfg.port, path: '/api/health', method: 'GET', agent: false },
        (res) => {
          res.resume();
          res.on('end', () => done(res.statusCode === 200));
          res.on('error', () => done(false));
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        done(false);
      });
      req.on('error', () => done(false));
      req.end();
    } catch {
      done(false);
    }
  });
}

// ── OFF-001: model real do chat do Cline + watchdog de inatividade ───────────

/**
 * Modelo do chat do Cline, lido de `~/.cline/data/globalState.json`.
 *
 * O payload do hook do Cline não traz modelo (`model:'chat'`), então o painel
 * do office ficava sem `model`. O estado do próprio Cline diz qual
 * `provider`/`model` está no modo atual: `planModeApiProvider` /
 * `planModeApiModelId` (ou `act…`), conforme `mode` (`plan` | `act` | `yolo`).
 * Devolve `<provider>/<modelId>` (<= 100 chars) ou undefined.
 */
export function clineChatModel(home: string = os.homedir()): string | undefined {
  const file = path.join(home, '.cline', 'data', 'globalState.json');
  const estado = readJsonFile(file);
  if (!isPlainObject(estado)) return undefined;
  const modo = String(estado.mode ?? '').toLowerCase();
  const ato = modo === 'act' || modo === 'yolo' ? 'act' : 'plan';
  const provider = (estado[`${ato}ModeApiProvider`] ?? estado.planModeApiProvider) as unknown;
  const modelo = (estado[`${ato}ModeApiModelId`] ?? estado.planModeApiModelId) as unknown;
  if (typeof modelo !== 'string' || !modelo.trim()) return undefined;
  const p = typeof provider === 'string' && provider.trim() ? provider.trim() : '';
  const m = p ? `${p}/${modelo.trim()}` : modelo.trim();
  return m.slice(0, 100);
}

export const DEFAULT_OFFICE_IDLE_SESSION_MS = 30 * 60_000; // 30 min

/**
 * OFF-001: uma sessão ficou inativa além do TTL (sem `session_end`)?
 * Função pura para o watchdog ser testável sem rede. Status `symbol` original?
 * Devolve true quando passou `ttlMs` desde `lastEventAt` e a sessão não term.
 */
export function watchdogExpired(lastEventAt: number, now: number, ttlMs: number = DEFAULT_OFFICE_IDLE_SESSION_MS): boolean {
  if (!Number.isFinite(lastEventAt) || !Number.isFinite(now)) return false;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  return now - lastEventAt >= ttlMs;
}

/**
 * OFF-001: evento sintético de `session_end` para o watchdog (fecha a sessão
 * inativa no office). Mantém `sessionId`/`traceId` para o key do agente casar.
 */
export function watchdogSessionEnd(last: AgentEvent): AgentEvent {
  return {
    ...last,
    phase: 'session_end',
    at: new Date().toISOString(),
    ...(last.tool ? { tool: undefined } : {}),
  } as AgentEvent;
}
