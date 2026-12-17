import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import {
  centralEventLogPath,
  defaultEventLogPath,
  emitAgentEvent,
  type AgentEvent,
  type AgentPhase,
  writeEventLine,
} from '../core/AgentEvent.js';

/**
 * HarnessHook — o que os hooks de sessão FAZEM quando o chat chama `ai ops hook`.
 *
 * POR QUE existe: cada provedor de chat tem o seu formato de hook (Cline, Kiro,
 * Claude). Todos chamam o mesmo adaptador (`.harness/hook.mjs` → `ai ops hook
 * <evento>`), que normaliza o evento e age. Aqui é o cérebro, sem dependência
 * de provedor: é função de (evento, payload) → ações.
 *
 * REGRA DE OURO (0 crédito): nunca chama LLM. Só garante o dashboard, grava um
 * evento no monitor (`.harness/logs/events.jsonl`) e imprime contexto curto.
 *
 * SÓ AGE ONDE HÁ HARNESS: sem `.harness/` no cwd, devolve `{ skipped: true }` —
 * um repo sem harness não paga custo nem sujeira.
 */

export type EventoNormalizado =
  | 'session_start'
  | 'user_prompt_submit'
  | 'tool_call'
  | 'tool_result'
  | 'agent_end'
  | 'agent_error'
  | 'agent_abort'
  | 'outro';

/**
 * Nomes que cada provedor usa → o vocabulário normalizado do harness.
 *
 * Por que `tool_call`/`tool_result`/`agent_error` existem: o chat também é um
 * agente no palco. Sem eles o avatar do chat só teria `waiting`/`thinking`
 * (parecia "travado"); com eles o escritório 3D mostra `writing`/`reading`/
 * `testing`/`error` conforme a ferramenta que o Cline está usando.
 */
const MAPA_EVENTOS: Record<string, EventoNormalizado> = {
  // normalizados (o adaptador passa como argumento)
  session_start: 'session_start',
  user_prompt_submit: 'user_prompt_submit',
  tool_call: 'tool_call',
  tool_result: 'tool_result',
  agent_end: 'agent_end',
  agent_error: 'agent_error',
  agent_abort: 'agent_abort',
  // Cline CLI (HOOK_CONFIG_FILE_EVENT_MAP: TaskStart→agent_start, PreToolUse→tool_call,
  // PostToolUse→tool_result, TaskComplete→agent_end, TaskError→agent_error ...)
  taskstart: 'session_start',
  agent_start: 'session_start',
  agent_resume: 'session_start',
  taskresume: 'session_start',
  userpromptsubmit: 'user_prompt_submit',
  prompt_submit: 'user_prompt_submit',
  pretooluse: 'tool_call',
  posttooluse: 'tool_result',
  taskcomplete: 'agent_end',
  taskerror: 'agent_error',
  taskcancel: 'agent_abort',
  // Kiro (trigger)
  sessionstart: 'session_start',
  stop: 'agent_end',
};

/**
 * Normaliza o nome do evento a partir do argumento do adaptador e/ou do
 * payload (que traz o nome do provedor). Sempre devolve um dos 4 valores.
 */
export function normalizarEvento(
  evento: string,
  payload: Record<string, unknown> = {},
): EventoNormalizado {
  const doArg = String(evento || '')
    .replace(/[-\s]/g, '_')
    .toLowerCase();
  const doPayload = String(
    (payload.hookName ?? payload.hook_event_name ?? payload.trigger ?? payload.evento ?? '') as string,
  )
    .replace(/[-\s]/g, '_')
    .toLowerCase();

  for (const candidato of [doArg, doPayload]) {
    if (!candidato) continue;
    const mapa = MAPA_EVENTOS[candidato];
    if (mapa) return mapa;
  }
  return 'outro';
}

/** Provedor de chat que disparou (para o evento do monitor). */
export function detectarProvedor(payload: Record<string, unknown> = {}, evento: string): string {
  const p = payload;
  if (typeof p.hook_event_name === 'string') return 'claude';
  if (typeof p.hookName === 'string') return 'cline';
  if (typeof p.trigger === 'string') return 'kiro';
  if (typeof p.provider === 'string') return p.provider;
  // Sem payload (adaptador .clinerules/hooks passa só o nome do evento): o
  // default é 'cline' — era 'provedor', o que criava um 2º avatar fantasma
  // (`chat@provedor.chat`) ao lado de `chat@cline.chat` no mesmo escritório.
  const doEvento = String(evento || '').toLowerCase();
  if (doEvento === 'taskstart' || doEvento === 'userpromptsubmit' || doEvento === 'taskcomplete') {
    return 'cline';
  }
  return 'provedor';
}

/**
 * Identidade estável do chat no palco.
 *
 * POR QUE: o Cline CLI manda `taskId` em todo payload. Usá-lo como sufixo
 * mantém uma sessão = um avatar (sem duplicata), e o `traceId` no evento
 * permite filtrar "esta conversa" no dashboard. Sem `taskId` (Kiro/Claude ou
 * payload vazio), cai no `chat@<provedor>.chat` estável de antes.
 */
export function sessaoDoPayload(payload: Record<string, unknown> = {}): string {
  const p = payload;
  const candidatos = [p.taskId, p.task_id, p.sessionId, p.session_id, p.conversationId];
  for (const c of candidatos) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

/** Nome da ferramenta (tool_call/tool_result) → fase do palco. */
export function faseDaFerramenta(payload: Record<string, unknown> = {}): AgentPhase | undefined {
  const tc = (payload.tool_call ?? payload.toolCall) as { name?: unknown } | undefined;
  const pre = (payload.preToolUse ?? payload.pre_tool_use) as { toolName?: unknown } | undefined;
  const post = (payload.postToolUse ?? payload.post_tool_use) as { toolName?: unknown } | undefined;
  const nome = String((pre?.toolName ?? post?.toolName ?? tc?.name ?? '') || '').toLowerCase();
  if (!nome) return undefined;
  // O vocabulário do Cline (Dd no binário): readFile, search, bash, webFetch,
  // editor, applyPatch, skills, askQuestion, submit. Também os da nossa CLI
  // (read_file, write_to_file, execute_command...).
  if (/read|search|list|get_file|info|fetch|web/.test(nome)) return 'reading';
  if (/edit|write|patch|apply|create|insert/.test(nome)) return 'writing';
  if (/bash|command|terminal|exec|shell|run/.test(nome)) return 'testing';
  if (/ask|submit|skill/.test(nome)) return 'reporting';
  return 'thinking';
}

/**
 * Fase do palco por evento normalizado. O buraco que existia: `agent_end`
 * gravava `waiting` (o chat nunca ficava `done`) e `tool_call`/`tool_result`
 * não existiam (o chat nunca saía de `thinking`).
 */
export function faseDoEvento(
  evento: EventoNormalizado,
  payload: Record<string, unknown> = {},
): AgentPhase {
  switch (evento) {
    case 'user_prompt_submit':
      return 'thinking';
    case 'tool_call':
    case 'tool_result':
      return faseDaFerramenta(payload) ?? 'thinking';
    case 'agent_end':
      return 'done';
    case 'agent_error':
    case 'agent_abort':
      return 'error';
    case 'session_start':
    default:
      return 'waiting';
  }
}

export interface ExecutarHookEntrada {
  evento: string;
  payload?: Record<string, unknown>;
  cwd: string;
  /** provedor declarado pelo adaptador (cline|kiro|claude) — vence a deteção do payload. */
  provedor?: string;
  /** injeção para teste: grava o evento (default: writeEventLine). */
  gravarEvento?: (caminho: string, ev: AgentEvent) => void;
  /** injeção para teste: garante o dashboard (default: ensureDashboard). */
  garantirDashboard?: (cwd: string) => boolean;
  /** injeção para teste: contexto curto (default: contextoCurto). */
  contexto?: (cwd: string) => string;
}

export interface ExecutarHookSaida {
  skipped?: boolean;
  evento: EventoNormalizado;
  provedor: string;
  /** linhas impressas no stdout (contexto para o chat). */
  stdout: string;
  /** caminho do arquivo de eventos, quando gravou. */
  eventoGravado?: string;
  dashboard?: boolean;
}

/** existe `.harness/` neste cwd? (gate: só age onde há harness) */
export function temHarness(cwd: string): boolean {
  try {
    return fs.statSync(path.join(cwd, '.harness')).isDirectory();
  } catch {
    return false;
  }
}

/** Garante o dashboard rodando em background (porta 3000 livre → sobe). */
export function ensureDashboard(cwd: string): boolean {
  // Em teste (check-hooks) o dashboard não deve ser disparado: seria um
  // processo órfão com cwd num tmpdir apagado. A flag é o único controle.
  if (process.env.HARNESS_HOOK_NO_DASHBOARD === '1') return false;
  const porta = Number(process.env.DASHBOARD_PORT ?? 3000);
  // Já está no ar? (alguém escuta 127.0.0.1:porta) → não sobe outro.
  // Síncrono e barato: connect em loopback com timeout curto (o hook é rápido).
  try {
    const r = spawnSync(process.execPath, [
      '-e',
      `const s=require('net').connect(${porta},'127.0.0.1',()=>{process.exit(0)});` +
        `s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),800);`,
    ], { stdio: 'ignore', timeout: 1500 });
    if (r.status === 0) return false;
  } catch {
    // se o probe falhar, tenta subir (o pior caso é o spawn abaixo).
  }
  try {
    const cli = path.join(
      path.dirname(new URL(import.meta.url).pathname),
      '..',
      '..',
      'dist',
      'index.js',
    );
    const filho = spawn(process.execPath, [cli, 'ops', 'dashboard'], {
      cwd,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, DASHBOARD_PORT: String(porta) },
    });
    filho.unref();
    try {
      fs.writeFileSync(
        path.join(cwd, '.harness', 'logs', 'dashboard.pid'),
        String(filho.pid ?? ''),
        'utf8',
      );
    } catch {
      // gravar pid é só operacional; não impede nada.
    }
    return true;
  } catch {
    return false;
  }
}

/** Contexto enxuto (0 crédito): mapa direcional/lições, se existirem. */
export function contextoCurto(cwd: string): string {
  const linhas: string[] = [];
  const kb = path.join(cwd, '.harness', 'context', 'repo-map.md');
  if (fs.existsSync(kb)) {
    linhas.push(
      '[harness] mapa direcional disponível: .harness/context/repo-map.md (ai ops knowledge show "<termo>")',
    );
  }
  const licoes = path.join(cwd, '.harness', 'memory', 'LESSONS.md');
  if (fs.existsSync(licoes)) {
    linhas.push('[harness] lições: .harness/memory/LESSONS.md (ler antes de implementar)');
  }
  linhas.push('[harness] todo pedido roda pelo harness: executar `ai …` e responder com a saída real.');
  return linhas.join('\n');
}

/**
 * Executa o hook. NUNCA lança: qualquer falha vira log e segue (best-effort).
 */
export function executarHook({
  evento,
  payload = {},
  cwd,
  provedor: provedorDeclarado,
  gravarEvento: gravarEventoInjetado,
  garantirDashboard = ensureDashboard,
  contexto = contextoCurto,
}: ExecutarHookEntrada): ExecutarHookSaida {
  // injeção de teste (gravarEvento) tem precedência; sem ela, emite CENTRALIZADO.
  const gravadorInjetado = typeof gravarEventoInjetado === 'function';
  const gravarEvento = gravarEventoInjetado ?? writeEventLine;
  const normalizado = normalizarEvento(evento, payload);
  // O provedor declarado pelo adaptador (ex.: o script `.clinerules/hooks/*`
  // passa `cline`) vence a deteção pelo payload — sem isso um hook sem payload
  // caía em 'provedor' e criava um avatar fantasma `chat@provedor`.
  const provedor = provedorDeclarado || detectarProvedor(payload, evento);

  if (!temHarness(cwd)) {
    return { skipped: true, evento: normalizado, provedor, stdout: '' };
  }

  let gravado: string | undefined;
  let dashboard: boolean | undefined;
  try {
    const sessao = sessaoDoPayload(payload);
    const fase = faseDoEvento(normalizado, payload);
    const ev: AgentEvent = {
      v: 1,
      // traceId = uma unidade de trabalho (turno). A conversa vai em sessionId.
      traceId: sessao || 'chat',
      // Uma persona de chat POR PROVEDOR (antes: uma por conversa/taskId →
      // acumulava "várias personas" no palco depois de done).
      agentId: `chat@${provedor}`,
      parentId: null,
      squad: 'chat',
      persona: 'chat',
      phase: fase,
      at: new Date().toISOString(),
      model: typeof payload.model === 'string' ? payload.model : 'chat',
      // Session = a conversa (agrupa os turnos); run = o turno (prompt).
      ...(sessao ? { sessionId: sessao } : {}),
      ...(sessao ? { runId: `${sessao}:${fase}:${normalizado}` } : {}),
    };
    // MON-006: CENTRALIZADO — o monitor é um só (qualquer projeto). Grava no
    // JSONL central (`HARNESS_HOME/logs/events.jsonl`) + espelho no projeto.
    if (gravadorInjetado) gravarEvento(defaultEventLogPath(cwd), ev);
    else emitAgentEvent(cwd, ev);
    gravado = gravadorInjetado ? defaultEventLogPath(cwd) : centralEventLogPath();
  } catch {
    // observabilidade nunca derruba a sessão
  }

  if (normalizado === 'session_start') {
    try {
      dashboard = garantirDashboard(cwd);
    } catch {
      dashboard = false;
    }
  }

  let stdout = '';
  if (normalizado === 'session_start' || normalizado === 'user_prompt_submit') {
    try {
      stdout = contexto(cwd);
    } catch {
      stdout = '';
    }
  }

  return {
    evento: normalizado,
    provedor,
    stdout,
    ...(gravado ? { eventoGravado: gravado } : {}),
    ...(dashboard !== undefined ? { dashboard } : {}),
  };
}
