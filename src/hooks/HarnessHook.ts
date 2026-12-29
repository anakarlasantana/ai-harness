import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import {
  centralEventLogPath,
  defaultEventLogPath,
  emitAgentEvent,
  nextStageTransition,
  readEventLines,
  rememberStage,
  stageTransitionEvent,
  type AgentEvent,
  type AgentPhase,
  writeEventLine,
} from '../core/AgentEvent.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';
import { agentModelOf, delegatedAgents, hookSpecOf, isDelegationTool } from '../context/ProviderHookTable.js';
import { clineChatModel } from '../monitor/OfficeBridge.js';
import { pendingSubagents, subagentDoneEvent } from '../monitor/SubagentPending.js';
import { appendStageWindow } from '../audit/AuditFanOut.js';
import { STAGE_CONFIG } from '../context/stages.js';
import {
  demandFromCommand,
  demandFromPath,
  knownSpecIds,
  linkDemand,
  linkedDemand,
} from './SessionDemand.js';
import { evaluateGuard, logGuardVerdict, normalizeGuardCall } from './CommandGuard.js';
import { applyPromptAuthorization } from './PromptAuthorization.js';
import { classifyShellCommand, type ShellClass } from './ShellCommandClass.js';
import type { StageOrigin } from '../core/AgentEvent.js';
import {
  alertKey,
  evaluateFlowPolicy,
  flowViolations,
  globRegex,
  productChanges,
  readFlowState,
  writeFlowState,
  type FlowFacts,
  type FlowViolation,
} from './FlowPolicy.js';
import { specApproved } from '../spec/Autonomy.js';
import { evaluatePlanRisk, parseTaskPlan } from '../spec/TaskPlan.js';
import { findSpec } from '../spec/SpecDocument.js';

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
  /** OFF-001: fim de SESSÃO (fechou o chat/CLI) — diferente de `agent_end` (fim de turno). */
  | 'session_end'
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
  // OFF-001: fim de SESSÃO (fechou o chat/CLI) — mapeado para o `SessionEnd` do office.
  session_end: 'session_end',
  sessionshutdown: 'session_end',
  session_shutdown: 'session_end',
  sessionend: 'session_end',
  session_end_event: 'session_end',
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
    case 'session_end':
      return 'session_end';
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
  /** MON-009: `block` quando a política de fluxo recusa a ação (exit 2 no CLI). */
  flowAction?: 'ok' | 'warn' | 'block';
  /** MON-009: mensagem da política (vai para o stderr do chat). */
  flowMessage?: string;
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
  let flowAction: 'ok' | 'warn' | 'block' | undefined;
  let flowMessage: string | undefined;

  // Guard de comandos: recusa ANTES da ação, por regras do alvo (`flow.guard`). Independe de
  // sessão e de gravar evento. Falha ao avaliar vira aviso (nunca derruba, nunca silencia).
  let guardMessage: string | undefined;
  let guardAction: 'ok' | 'warn' | 'block' = 'ok';
  if (normalizado === 'tool_call') {
    try {
      const guardConfig = (LocalContextLoader.load(cwd).config as { flow?: { guard?: Parameters<typeof evaluateGuard>[0] } }).flow?.guard;
      if (guardConfig && guardConfig.mode !== 'off') {
        const chamada = normalizeGuardCall(payload, provedor);
        const veredito = evaluateGuard(guardConfig, chamada, { cwd });
        logGuardVerdict(cwd, chamada, veredito);
        guardAction = veredito.action;
        guardMessage = veredito.message;
      }
    } catch (erro) {
      guardAction = 'warn';
      guardMessage = `AVISO do guard do harness: não foi possível avaliar (${erro instanceof Error ? erro.message : String(erro)}). Confira flow.guard em .harness/context.json.`;
    }
  }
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
    const agentId = agente ? `${agente}@${provedor}` : `chat@${provedor}`;
    // OFF-001: o payload do Cline não traz modelo; para o chat o modelo real
    // vem do `~/.cline/data/globalState.json` (plan/act provider + modelId).
    const model =
      (agente && agentModelOf(cwd, provedor, agente)) ||
      (typeof payload.model === 'string' && payload.model && payload.model !== 'chat' ? payload.model : undefined) ||
      (provedor === 'cline' ? clineChatModel() : undefined) ||
      (typeof payload.model === 'string' ? payload.model : 'chat');

    // MON-009 CA-1: o vínculo com a DEMANDA só nasce de evidência explícita —
    // comando `ai … <id>` com uma spec que existe, ou escrita dentro de `spec/<ID>-*`.
    // Sem vínculo, `traceId` continua sendo a sessão (o passado não muda).
    const conhecidos = knownSpecIds(cwd);
    const ehDelegado = Boolean(agente && !papel.stage && delegatedAgents(payload.tool_input ?? payload.toolInput).includes(agente));
    if (sessao && !ehDelegado) {
      const porComando = normalizado === 'tool_call'
        ? demandFromCommand(comandoDoShell(payload), conhecidos)
        : [];
      for (const id of porComando) linkDemand(cwd, sessao, id);
      if (normalizado === 'tool_call' && porComando.length === 0) {
        for (const alvo of caminhosEditados(payload)) {
          const id = demandFromPath(cwd, alvo, conhecidos);
          if (id) linkDemand(cwd, sessao, id);
        }
      }
    }
    const demanda = linkedDemand(cwd, sessao) ?? undefined;
    const traceId = demanda || sessao || 'chat';

    // MON-009 CA-2/CA-3: a etapa exibida tem origem declarada, delegada ou inferida
    // (com motivo curto). Sem evidência, `desconhecida`. O texto do comando NÃO é gravado.
    const etapa = evidenciaDeEtapa({
      papel,
      agente,
      payload,
      normalizado,
      ferramenta,
      propagaAoFilho: ehDelegado,
      fase,
    });

    const ev: AgentEvent = {
      v: 1,
      // traceId = a DEMANDA quando há vínculo; senão a sessão. A conversa vai em sessionId.
      traceId,
      // Uma persona POR AGENTE E PROVEDOR (não por conversa).
      agentId,
      parentId: null,
      squad: etapa.squad,
      persona: agente || 'chat',
      phase: fase,
      at: new Date().toISOString(),
      model,
      provider: provedor,
      ...(ferramenta && (normalizado === 'tool_call' || normalizado === 'tool_result') ? { tool: ferramenta } : {}),
      ...etapa.stageOrigin ? { stageOrigin: etapa.stageOrigin } : {},
      ...etapa.stageWhy ? { stageWhy: etapa.stageWhy } : {},
      ...etapa.shellClass ? { shellClass: etapa.shellClass } : {},
      // Session = a conversa (agrupa os turnos); run = o turno (prompt).
      ...(sessao ? { sessionId: sessao } : {}),
      ...(sessao ? { runId: `${sessao}:${fase}:${normalizado}` } : {}),
    };
    gravar(ev);

    // OFF-002 CA-9: o Kiro tem o `ToolResult` do `subagent` mas o hook `postToolUse`
    // não gera `done` — o subagente ficaria `unknown` no office por 3 h. Quando o PAI
    // termina o turno (`agent_end`) ou segue para a próxima tool (`tool_call`), fecha
    // os subagentes pendentes da sessão com um `done` (vira `SubagentStop`).
    // Fechar ANTES de gravar a delegação nova (senão o filho recém-criado fecharia).
    if (sessao && (normalizado === 'agent_end' || normalizado === 'tool_call')) {
      try {
        const pendentes = pendingSubagents(readEventLines(defaultEventLogPath(cwd)), sessao);
        for (const filho of pendentes) gravar(subagentDoneEvent(filho));
      } catch {
        // observabilidade nunca derruba o hook
      }
    }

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
          ...(papelFilho.stage ? { stageOrigin: 'delegada' as const, stageWhy: `delegação a ${delegado}` } : {}),
          ...(falhou ? { ok: false, error: erroDaFerramenta(payload) } : {}),
          ...(sessao ? { sessionId: sessao } : {}),
        });
        // Delegação a um agente de ETAPA = passo do fluxo (timeline da demanda).
        if (papelFilho.stage) {
          // U6: grava a janela de custo da delegação. O `ai ops cost --kiro`
          // lê `.harness/audit/windows.json` e atribui o turno à etapa/persona
          // (em vez de `nao-atribuido`).
          const agora = new Date().toISOString();
          try {
            appendStageWindow(cwd, {
              etapa: papelFilho.stage,
              persona: delegado,
              inicio: agora,
              fim: agora,
            });
          } catch {
            // observabilidade nunca derruba o hook
          }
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

    // MON-009 CA-5/6/7: política de fluxo (default `off`; o alvo liga em `warn`
    // ou `block`). Avalia a ação ANTES de acontecer (tool_call) e o diff no fim
    // do turno (agent_end). Nunca chama modelo; nunca grava o texto do comando.
    try {
      const cfg = LocalContextLoader.load(cwd).config as {
        flow?: { mode?: 'off' | 'warn' | 'block'; productPaths?: string[] };
      };
      const modo = cfg.flow?.mode === 'warn' || cfg.flow?.mode === 'block' ? cfg.flow.mode : 'off';
      if (modo !== 'off' && sessao) {
        const politico = avaliarPoliticaDeFluxo({
          cwd,
          sessao,
          demanda: demanda ?? null,
          normalizado,
          papel,
          ferramenta,
          payload,
          agente,
          etapa: etapa.squad,
          origem: etapa.stageOrigin,
          provedor,
          config: cfg.flow,
        });
        if (politico) {
          flowAction = politico.action;
          flowMessage = politico.message;
          if (politico.action !== 'ok') {
            const emitidos = readFlowState(cwd, sessao)?.emitted ?? {};
            for (const v of politico.violations) {
              const chave = alertKey(v.rule, etapa.squad);
              if (emitidos[chave]) continue; // MON-010 CA-5: 1 alerta por ocorrência
              emitidos[chave] = true;
              gravar({
                v: 1,
                traceId,
                agentId: `flow@${traceId}`,
                parentId: null,
                squad: etapa.squad,
                persona: `alerta:${v.rule}`,
                phase: 'error',
                at: new Date().toISOString(),
                provider: provedor,
                source: undefined,
                ...(demanda ? { sessionId: sessao } : {}),
                error: `${v.rule}: ${v.detail}`,
              });
            }
            const st = readFlowState(cwd, sessao);
            if (st) writeFlowState(cwd, sessao, { ...st, emitted: emitidos });
          }
        }
      }
    } catch {
      // política é observabilidade/guarda; nunca derruba o hook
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

  if (guardAction !== 'ok' && guardMessage) {
    // block do guard vence; mensagens do fluxo e do guard se somam.
    const juntas = [guardMessage, flowMessage].filter(Boolean).join('\n');
    flowMessage = juntas;
    flowAction = guardAction === 'block' || flowAction === 'block' ? 'block' : 'warn';
  }

  let stdout = '';
  if (normalizado === 'session_start' || normalizado === 'user_prompt_submit') {
    try {
      stdout = contexto(cwd);
    } catch {
      stdout = '';
    }
  }

  // A frase do usuário vira autorização (só o texto digitado chega neste evento).
  if (normalizado === 'user_prompt_submit') {
    const prompt = typeof payload.prompt === 'string' ? payload.prompt : (process.env.USER_PROMPT ?? '');
    try {
      const guard = (LocalContextLoader.load(cwd).config as { flow?: { guard?: Parameters<typeof applyPromptAuthorization>[0]['guard'] } }).flow?.guard;
      const aviso = applyPromptAuthorization({ cwd, prompt, guard });
      if (aviso) stdout = stdout ? `${stdout}\n${aviso}` : aviso;
    } catch {
      // contrato ilegível: o guard avisa no tool_call; aqui não há o que conceder
    }
  }

  return {
    evento: normalizado,
    provedor,
    stdout,
    ...(gravado ? { eventoGravado: gravado } : {}),
    ...(dashboard !== undefined ? { dashboard } : {}),
    ...(flowAction ? { flowAction } : {}),
    ...(flowMessage ? { flowMessage } : {}),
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

/** Texto do comando de um payload `shell` (Kiro/Cline/Claude): `tool_input.command`. */
export function comandoDoShell(payload: Record<string, unknown> = {}): string {
  const ti = (payload.tool_input ?? payload.toolInput) as { command?: unknown } | undefined;
  return typeof ti?.command === 'string' ? ti.command : '';
}

/**
 * Caminhos que o payload está EDitando/gravando (write/edit). Ferramenta de
 * leitura não conta: ler uma spec não vincula a sessão a ela.
 */
export function caminhosEditados(payload: Record<string, unknown> = {}): string[] {
  const ferramenta = nomeDaFerramenta(payload).toLowerCase();
  if (!ferramenta || /read|search|list|get_file|info|fetch|web|grep|find/.test(ferramenta)) return [];
  const ti = (payload.tool_input ?? payload.toolInput) as Record<string, unknown> | undefined;
  if (!ti) return [];
  const out: string[] = [];
  const visitar = (no: unknown, profundidade: number): void => {
    if (profundidade > 4 || no === null || typeof no !== 'object') return;
    if (Array.isArray(no)) {
      for (const item of no) visitar(item, profundidade + 1);
      return;
    }
    const obj = no as Record<string, unknown>;
    for (const chave of ['path', 'file', 'filePath', 'file_path', 'target', 'destination']) {
      const v = obj[chave];
      if (typeof v === 'string' && v.trim()) out.push(v.trim());
    }
    for (const v of Object.values(obj)) if (typeof v === 'object') visitar(v, profundidade + 1);
  };
  visitar(ti, 0);
  return [...new Set(out)];
}

export interface EvidenciaDeEtapa {
  squad: string;
  stageOrigin?: StageOrigin;
  stageWhy?: string;
  shellClass?: ShellClass;
}

/**
 * MON-009 CA-2: a etapa exibida no monitor, com a ORIGEM e o motivo curto.
 *
 * Precedência (nunca "suposta"): `declarada` (agente de etapa ou comando `ai`),
 * `delegada` (filho de uma delegação), `inferida` (ação observada: escrita na
 * spec, teste em atividade), `desconhecida` quando nada disso vale. O `auto`
 * do orquestrador continua `chat`/`auto` — o modelo jamais é inferido.
 */
export function evidenciaDeEtapa(input: {
  papel: { squad: string; stage?: string };
  agente?: string;
  payload: Record<string, unknown>;
  normalizado: EventoNormalizado;
  ferramenta: string;
  propagaAoFilho: boolean;
  fase: AgentPhase;
}): EvidenciaDeEtapa {
  const { papel, payload, normalizado, ferramenta, propagaAoFilho, fase } = input;
  const shellClass: ShellClass | undefined =
    normalizado === 'tool_call' || normalizado === 'tool_result'
      ? (() => {
          const c = comandoDoShell(payload);
          return c ? classifyShellCommand(c) : undefined;
        })()
      : undefined;

  // 1. DECLARADA: o próprio agente é de etapa (`harness-<etapa>`) — o nome declara.
  if (papel.stage) {
    return { squad: papel.stage, stageOrigin: 'declarada', stageWhy: `agente ${input.agente}`, ...(shellClass ? { shellClass } : {}) };
  }
  // 2. DECLARADA: comando `ai` que carrega a etapa (`ai build code`, `ai verify audit`).
  const etapaCmd = etapaDoComandoAi(comandoDoShell(payload));
  if (etapaCmd) {
    return { squad: etapaCmd, stageOrigin: 'declarada', stageWhy: 'comando ai', ...(shellClass ? { shellClass } : {}) };
  }
  // 3. DELEGADA: o filho herda a etapa que o pai passou (o filho é `harness-<etapa>`; sem
  //    etapa própria, fica `chat` com origem delegada).
  if (propagaAoFilho) {
    return { squad: papel.squad, stageOrigin: 'delegada', stageWhy: 'subagente', ...(shellClass ? { shellClass } : {}) };
  }
  // 4. INFERIDA: ação observada no chat (sem agente de etapa).
  if (shellClass === 'reading') {
    return { squad: 'chat', stageOrigin: 'inferida', stageWhy: 'leitura', shellClass };
  }
  if (shellClass === 'testing') {
    return { squad: 'qa', stageOrigin: 'inferida', stageWhy: 'teste (shell)', shellClass };
  }
  const ferramentaBaixa = ferramenta.toLowerCase();
  if (shellClass === 'writing' || /edit|write|patch|apply|create|insert/.test(ferramentaBaixa)) {
    const alvos = caminhosEditados(payload);
    const naSpec = alvos.some((a) => /(^|\/)spec\//.test(a.replace(/\\/g, '/')));
    if (naSpec) return { squad: 'spec', stageOrigin: 'inferida', stageWhy: 'escrita na spec', ...(shellClass ? { shellClass } : {}) };
    return { squad: 'code', stageOrigin: 'inferida', stageWhy: 'escrita', ...(shellClass ? { shellClass } : {}) };
  }
  if (normalizado === 'user_prompt_submit' || fase === 'thinking' || fase === 'waiting' || fase === 'done' || fase === 'error') {
    return { squad: papel.squad, ...(shellClass ? { shellClass } : {}) };
  }
  return { squad: papel.squad, stageOrigin: 'desconhecida', stageWhy: 'sem evidência', ...(shellClass ? { shellClass } : {}) };
}

/**
 * Etapa de um comando `ai` conforme o grupo (`ai spec …` → spec; `ai build code`
 * → code; `ai verify audit` → audit). Só a PRESENÇA do comando declara; o
 * vínculo com a demanda é outro passo (CA-1).
 */
export function etapaDoComandoAi(command: string): string | undefined {
  if (!command) return undefined;
  const m = /(?:^|[;&|(]\s*|\s)(?:env\s+\S+\s+)?(?:ai|ai-harness)\s+([a-z-]+)(?:\s+([a-z-]+))?/.exec(command);
  if (!m) return undefined;
  const grupo = m[1]!;
  const sub = m[2] ?? '';
  if (grupo === 'spec' && !/^(list|review)$/.test(sub)) return 'spec';
  if (grupo === 'plan' && sub !== 'list') return 'plan';
  if (grupo === 'fix') return 'rework';
  if (grupo === 'build') {
    return sub && Object.prototype.hasOwnProperty.call(STAGE_CONFIG, sub) ? sub : 'code';
  }
  if (grupo === 'verify') {
    if (sub === 'audit') return 'audit';
    if (sub === 'e2e') return 'e2e';
    if (sub === 'ready' || sub === 'proofs' || sub === 'api' || sub === 'docs') return 'qa';
  }
  return undefined;
}

/**
 * MON-009 CA-5/6/7: avalia a política de fluxo para esta ação.
 *
 * Antes da ação (`tool_call`): registra o que a sessão já fez (escreveu produto,
 * delegou etapa, rodou review) e cobra a regra ANTES que a ação aconteça — é o
 * único momento de `block`. No fim do turno (`agent_end`): confere o diff contra o
 * que foi observado (edição por script escapa da ferramenta; CA-7).
 *
 * O primeiro turno grava o snapshot do diff (`turnBaseline`): o que já estava
 * alterado antes da sessão não é atribuído a ela.
 */
function avaliarPoliticaDeFluxo(input: {
  cwd: string;
  sessao: string;
  demanda: string | null;
  normalizado: EventoNormalizado;
  papel: { squad: string; stage?: string };
  ferramenta: string;
  payload: Record<string, unknown>;
  agente?: string;
  etapa: string;
  origem?: StageOrigin;
  provedor?: string;
  config?: { mode?: 'off' | 'warn' | 'block'; productPaths?: string[] };
}): { action: 'ok' | 'warn' | 'block'; violations: FlowViolation[]; message: string } | null {
  const { cwd, sessao, demanda, normalizado, etapa, config } = input;
  if (!config) return null;
  const modo: 'off' | 'warn' | 'block' = config.mode === 'warn' || config.mode === 'block' ? config.mode : 'off';
  if (modo === 'off') return null;
  const produto = config.productPaths ?? ['**/*', '!**/*.spec.*', '!**/*.test.*', '!**/*.md'];
  const atual = readFlowState(cwd, sessao) ?? { demand: null, wroteProduct: false, delegatedStage: false, ranReview: false, written: [], turnBaseline: null };
  if (normalizado === 'tool_call' || normalizado === 'tool_result') {
    // escrita em produto: ferramenta de escrita/edit (não leitura) ou shell `writing`
    const classe = input.payload ? classifyShellCommand(comandoDoShell(input.payload)) : 'other';
    const editando = /edit|write|patch|apply|create|insert/.test(input.ferramenta.toLowerCase()) && caminhosEditados(input.payload).length > 0;
    if (classe === 'writing' || editando) {
      const alvos = caminhosEditados(input.payload);
      const toca = alvos.length === 0 ? classe === 'writing' : alvos.some((a) => productGlob(a, produto));
      if (toca) atual.wroteProduct = true;
      if (alvos.length > 0) atual.written = [...new Set([...atual.written, ...alvos])];
    }
    // CA-3 (MON-010): só é revisão do PRÓPRIO agente quando o agente é de etapa
    // `review`/`rework` (ele próprio revisou) — `ai build review` no chat delega
    // aos revisores e NÃO é revisão própria (40 alertas falsos em 23/12).
    if ((input.papel?.stage === 'review' || input.papel?.stage === 'rework') && !isDelegationTool(input.provedor, input.ferramenta)) {
      atual.ranReview = true;
    }
    // CA-4 (MON-010): delegação a agente de ETAPA (subagent/use_subagent/Task com
    // `harness-*`) liga `delegatedStage`: o agente certo fez a etapa.
    if (isDelegationTool(input.provedor, input.ferramenta)) {
      const delegados = delegatedAgents(input.payload?.tool_input ?? input.payload?.toolInput);
      if (delegados.some((d) => Boolean(papelDoAgente(cwd, d).stage))) atual.delegatedStage = true;
    }
  }
  if (normalizado === 'session_start' || normalizado === 'user_prompt_submit') atual.emitted = {};
  if (normalizado === 'session_start' || atual.turnBaseline === null) {
    atual.turnBaseline = productChanges(cwd, produto);
    atual.demand = demanda;
    writeFlowState(cwd, sessao, atual);
    return null;
  }
  if (demanda) atual.demand = demanda;

  let facts: FlowFacts | null = null;
  if (normalizado === 'tool_call') {
    // ANTES da ação: vale o estado até aqui + o efeito da própria ação.
    const snapshot = { ...atual };
    if (/edit|write|patch|apply|create|insert/.test(input.ferramenta.toLowerCase()) && caminhosEditados(input.payload).length > 0) {
      const alvos = caminhosEditados(input.payload);
      if (alvos.length === 0 || alvos.some((a) => productGlob(a, produto))) snapshot.wroteProduct = true;
    }
    // MON-010 CA-3: `ai build review` delega aos revisores; NÃO é revisão do chat.
    facts = {
      demand: demanda,
      specApproved: demanda ? specApproved(cwd, demanda) : false,
      planHasRisk: demanda ? planTemRisco(cwd, demanda) : false,
      delegatedStage: snapshot.delegatedStage,
      wroteProduct: snapshot.wroteProduct,
      ranReview: snapshot.ranReview,
      unobservedProductChanges: [],
    };
  }

  writeFlowState(cwd, sessao, atual);

  if (normalizado === 'agent_end') {
    // CA-7: diff no fim do turno contra o que foi observado; ignora o baseline.
    const agora = productChanges(cwd, produto);
    const baseline = new Set(atual.turnBaseline ?? []);
    const escrito = new Set(atual.written);
    const naoObservados = agora.filter((f) => !baseline.has(f) && !escrito.has(f));
    facts = {
      demand: demanda,
      specApproved: demanda ? specApproved(cwd, demanda) : false,
      planHasRisk: demanda ? planTemRisco(cwd, demanda) : false,
      delegatedStage: atual.delegatedStage,
      wroteProduct: atual.wroteProduct,
      ranReview: atual.ranReview,
      unobservedProductChanges: naoObservados,
    };
    // fim do turno: o baseline do próximo turno é o diff de agora
    writeFlowState(cwd, sessao, { ...atual, turnBaseline: agora });
  }
  if (!facts) return null;
  const viol = flowViolations(facts);
  return evaluateFlowPolicy(modo, viol);
}

/** O caminho casa o glob de produto? (o mesmo conceito do FlowPolicy.) */
function productGlob(file: string, produto: string[]): boolean {
  const incluem = produto.filter((g) => !g.startsWith('!')).map(globRegex);
  const excluem = produto.filter((g) => g.startsWith('!')).map((g) => globRegex(g.slice(1)));
  return incluem.some((r) => r.test(file)) && !excluem.some((r) => r.test(file));
}

/** O plano da demanda tem risco (G2 exigido: >3 tarefas, contrato ou migration)? */
function planTemRisco(cwd: string, demandId: string): boolean {
  try {
    return evaluatePlanRisk(parseTaskPlan(findSpec(cwd, demandId).dir)).exige;
  } catch {
    return false;
  }
}
