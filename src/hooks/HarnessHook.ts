import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import {
  centralEventLogPath,
  defaultEventLogPath,
  emitAgentEvent,
  nextStageTransition,
  rememberStage,
  stageTransitionEvent,
  type AgentEvent,
  type AgentPhase,
  writeEventLine,
} from '../core/AgentEvent.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { agentModelOf, delegatedAgents, hookSpecOf, isDelegationTool } from '../context/ProviderHookTable.js';
import { STAGE_CONFIG } from '../context/stages.js';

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
  // Kiro (trigger do agente: agentSpawn, userPromptSubmit, preToolUse, postToolUse, stop)
  sessionstart: 'session_start',
  agentspawn: 'session_start',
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
export function sessaoDoPayload(payload: Record<string, unknown> = {}, provedor?: string): string {
  const p = payload;
  // MON-007: provedor que entrega a sessão por variável de ambiente (Kiro: KIRO_SESSION_ID).
  const envName = hookSpecOf(provedor)?.sessionEnv;
  const doEnv = envName ? process.env[envName] : undefined;
  const candidatos = [p.taskId, p.task_id, p.sessionId, p.session_id, p.conversationId, doEnv];
  for (const c of candidatos) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

/** Nome da ferramenta do payload (Cline: preToolUse.toolName; Kiro/Claude: tool_name). */
export function nomeDaFerramenta(payload: Record<string, unknown> = {}): string {
  const tc = (payload.tool_call ?? payload.toolCall) as { name?: unknown } | undefined;
  const pre = (payload.preToolUse ?? payload.pre_tool_use) as { toolName?: unknown } | undefined;
  const post = (payload.postToolUse ?? payload.post_tool_use) as { toolName?: unknown } | undefined;
  return String((pre?.toolName ?? post?.toolName ?? payload.tool_name ?? tc?.name ?? '') || '');
}

/** Nome da ferramenta (tool_call/tool_result) → fase do palco. */
export function faseDaFerramenta(payload: Record<string, unknown> = {}): AgentPhase | undefined {
  const nome = nomeDaFerramenta(payload).toLowerCase();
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
  /** agente nomeado que disparou o hook (provedores `agent-config`, ex.: Kiro). */
  agente?: string;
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
  agente,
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
  const gravar = (ev: AgentEvent): void => {
    // MON-006: CENTRALIZADO — o monitor é um só (qualquer projeto).
    if (gravadorInjetado) gravarEvento(defaultEventLogPath(cwd), ev);
    else emitAgentEvent(cwd, ev);
    gravado = gravadorInjetado ? defaultEventLogPath(cwd) : centralEventLogPath();
  };
  try {
    const sessao = sessaoDoPayload(payload, provedor);
    const fase = faseDoEvento(normalizado, payload);
    const ferramenta = nomeDaFerramenta(payload);
    const papel = papelDoAgente(cwd, agente);
    const traceId = sessao || 'chat';
    const agentId = agente ? `${agente}@${provedor}` : `chat@${provedor}`;
    const model = (agente && agentModelOf(cwd, provedor, agente)) || (typeof payload.model === 'string' ? payload.model : 'chat');
    const ev: AgentEvent = {
      v: 1,
      // traceId = uma unidade de trabalho (a sessão). A conversa vai em sessionId.
      traceId,
      // Uma persona POR AGENTE E PROVEDOR (não por conversa).
      agentId,
      parentId: null,
      squad: papel.squad,
      persona: agente || 'chat',
      phase: fase,
      at: new Date().toISOString(),
      model,
      provider: provedor,
      ...(ferramenta && (normalizado === 'tool_call' || normalizado === 'tool_result') ? { tool: ferramenta } : {}),
      // Session = a conversa (agrupa os turnos); run = o turno (prompt).
      ...(sessao ? { sessionId: sessao } : {}),
      ...(sessao ? { runId: `${sessao}:${fase}:${normalizado}` } : {}),
    };
    gravar(ev);

    // MON-007 RN-6: delegação a subagente vira evento do agente delegado
    // (início no tool_call, fim no tool_result), com handoff do pai.
    if ((normalizado === 'tool_call' || normalizado === 'tool_result') && isDelegationTool(provedor, ferramenta)) {
      const falhou = normalizado === 'tool_result' && falhouFerramenta(payload);
      for (const delegado of delegatedAgents(payload.tool_input ?? payload.toolInput)) {
        const papelFilho = papelDoAgente(cwd, delegado);
        const squad = papelFilho.stage ?? papel.squad;
        const filhoId = `${delegado}@${provedor}`;
        const modelFilho = agentModelOf(cwd, provedor, delegado);
        gravar({
          v: 1,
          traceId,
          agentId: filhoId,
          parentId: agentId,
          squad,
          persona: delegado,
          phase: normalizado === 'tool_call' ? 'thinking' : falhou ? 'error' : 'done',
          at: new Date().toISOString(),
          ...(modelFilho ? { model: modelFilho } : {}),
          provider: provedor,
          handoff: { from: agentId, to: filhoId, reason: 'delegação' },
          ...(falhou ? { ok: false, error: erroDaFerramenta(payload) } : {}),
          ...(sessao ? { sessionId: sessao } : {}),
        });
        // Delegação a um agente de ETAPA = passo do fluxo (timeline da demanda).
        if (papelFilho.stage) {
          const tr = nextStageTransition(cwd, traceId, papelFilho.stage);
          gravar(
            stageTransitionEvent({
              traceId,
              from: tr.from,
              to: tr.to,
              state: normalizado === 'tool_call' ? 'start' : falhou ? 'blocked' : 'done',
              actor: 'agent',
              ...(modelFilho ? { model: modelFilho } : {}),
              provider: provedor,
            }),
          );
          if (normalizado === 'tool_call') rememberStage(cwd, traceId, papelFilho.stage);
        }
      }
    }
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

/** A ferramenta devolveu falha? (Kiro: tool_response.success=false; Claude: is_error). */
function falhouFerramenta(payload: Record<string, unknown>): boolean {
  const r = payload.tool_response as { success?: unknown; is_error?: unknown; isError?: unknown } | undefined;
  return !!r && (r.success === false || r.is_error === true || r.isError === true);
}

function erroDaFerramenta(payload: Record<string, unknown>): string {
  const r = payload.tool_response as { error?: unknown; result?: unknown } | undefined;
  const bruto = r?.error ?? r?.result ?? 'a delegação falhou';
  return String(typeof bruto === 'string' ? bruto : JSON.stringify(bruto)).slice(0, 240);
}

/**
 * Papel de um agente nomeado no palco: a etapa (quando o nome é `<prefixo><etapa>`)
 * e a sala. Prefixo vem do contrato (`umbrella.agentPrefix`, default `harness-`).
 * Agente que não é de etapa (orquestrador, especialista) fica na sala `chat`.
 */
export function papelDoAgente(cwd: string, agente: string | undefined): { squad: string; stage?: string } {
  if (!agente) return { squad: 'chat' };
  let prefixo = 'harness-';
  try {
    const u = (LocalContextLoader.load(cwd).config as { umbrella?: { agentPrefix?: string } }).umbrella;
    if (u?.agentPrefix) prefixo = u.agentPrefix;
  } catch {
    // sem contrato legível: usa o default
  }
  const etapa = agente.startsWith(prefixo) ? agente.slice(prefixo.length) : '';
  if (etapa && Object.prototype.hasOwnProperty.call(STAGE_CONFIG, etapa)) return { squad: etapa, stage: etapa };
  return { squad: 'chat' };
}
