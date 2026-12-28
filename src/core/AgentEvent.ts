import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import { sendOfficeEvent } from '../monitor/OfficeBridge.js';

/**
 * AgentEvent — o contrato de telemetria do monitoramento interativo (MON-001).
 *
 * POR QUE EXISTE: o `executionTrace` do `ExecutionRecord` grava por iteração
 * (`timestamp`, `activePersona`, `status`, `toolCalled`, `thought`, `model`) —
 * sem identidade de agente, sem pai/filho e sem "fase". Para o campus vivo
 * (salas = squads, nós = especialistas, handoff pai->filho) o palco precisa de
 * um evento com `agentId`, `parentId`, `squad`, `persona` e `phase`.
 *
 * ADITIVO: nada aqui altera `RunResult`, o `executionTrace` existente nem os
 * checks do harness. Custo de crédito: zero (é só emitir e escrever JSON).
 *
 * SSOT: cada evento é espelhado em `.harness/logs/events.jsonl` (append) para
 * replay; o SSE do `dashboard-server` lê do mesmo canal.
 */

/** Fase do agente no palco — mapeia 1:1 para a posição/estado visual. */
export type AgentPhase =
  | 'idle'
  | 'thinking'
  | 'reading'
  | 'writing'
  | 'testing'
  | 'reviewing'
  | 'reporting'
  | 'waiting'
  | 'done'
  | 'error'
  /** OFF-001: a SESSÃO acabou (fechou o chat/CLI) — distinto de `done` (fim de turno). */
  | 'session_end';

/** Métricas por agente (as chaves são as mesmas de `KiroUsage`). */
export interface AgentMetrics {
  credits?: number;
  tokensIn?: number;
  tokensOut?: number;
  cacheRead?: number;
  cacheWrite?: number;
  requests?: number;
}

/** Posição no palco (salas = squads; mesa = slot do especialista). */
export interface AgentLocation {
  room: string;
  desk: string;
}

/** Handoff: quem passou a bola para quem (feixe animado no edge). */
export interface AgentHandoff {
  from: string;
  to: string;
  reason: string;
}

/**
 * Transição de etapa da demanda (o "fluxo completo"): a persona sai da sala
 * `from` e vai para a sala `to`. Aditivo ao contrato v1.
 *
 * - `start`: a etapa `to` começou (o avatar viajante entra na sala `to`);
 * - `done`: a etapa `to` terminou (sala ganha ✓);
 * - `approved`: a spec foi aprovada pelo humano (gate G1 "autenticado");
 * - `validated`: `ai verify ready` passou (feature validada);
 * - `blocked`: etapa/gate falhou (sala ganha ✗).
 */
export type StageState = 'start' | 'done' | 'approved' | 'validated' | 'blocked';

/** Quem provocou o evento de fluxo. */
export type StageActor = 'agent' | 'human' | 'harness';

export interface AgentStageTransition {
  from: string;
  to: string;
  state: StageState;
}

/**
 * Origem do evento (MON-007 RN-2): o monitor separa trabalho real de simulação
 * e de teste. `real` = sessão de chat ou etapa `ai …` com provider de verdade.
 */
export type EventSource = 'real' | 'simulated' | 'test';

export const EVENT_SOURCES: readonly EventSource[] = ['real', 'simulated', 'test'];

/** Nomes de provider que nunca representam trabalho real (scripts de simulação). */
const SIMULATED_PROVIDERS = new Set(['fake', 'mock', 'stub', 'demo']);

/** Um evento de agente — o contrato versionado (`v: 1`). */
export interface AgentEvent {
  v: 1;
  /** taskId / demanda (ex.: '71356'). */
  traceId: string;
  /** ex.: 'code-reviewer@71356.audit'. */
  agentId: string;
  /** null = orquestrador; pai = 'developer@71356.qa'. */
  parentId: string | null;
  /** etapa: 'spec' | 'plan' | 'code' | 'qa' | 'audit' ... */
  squad: string;
  /** 'code-reviewer' | 'developer' | 'test-engineer' ... */
  persona: string;
  phase: AgentPhase;
  /** ISO. */
  at: string;
  durationMs?: number;
  model?: string;
  metrics?: AgentMetrics;
  location?: AgentLocation;
  handoff?: AgentHandoff;
  /** Transição de etapa (a persona viaja de `from` para `to` no escritório). */
  stage?: AgentStageTransition;
  /** Quem provocou: 'agent' | 'human' | 'harness' (aprox/validação). */
  actor?: StageActor;
  /**
   * Session (conversa): agrupa os traces de uma mesma sessão de chat (multi-turno).
   * Um `traceId` = uma unidade de trabalho (turno/run); a session amarra as
   * unidades. Alinhado ao modelo run → trace → session (LangSmith/Langfuse/Phoenix).
   */
  sessionId?: string;
  /** Run (um turno/prompt dentro da sessão). Opcional; ausente = o traceId. */
  runId?: string;
  /**
   * Projeto (basename do cwd): o monitor é CENTRAL e recebe eventos de qualquer
   * projeto — `project` diz de qual; `cwd` guarda o caminho completo.
   */
  project?: string;
  cwd?: string;
  /** Caminho do artefato (laudo, resultado-ct.json...). */
  evidence?: string;
  ok?: boolean;
  error?: string;
  /** Cruza com ~/.kiro/sessions (`parent_session_id`). */
  kiroSession?: string;
  /** MON-007: real | simulated | test. Ausente em eventos antigos (ver `classifyEventSource`). */
  source?: EventSource;
  /** MON-007: provedor que gerou o evento (kiro, cline, claude, openai…). */
  provider?: string;
  /** MON-008: última ferramenta usada (painel "Agora"). */
  tool?: string;
  /** MON-008: quem aprovou um gate humano (spec/plano). */
  approvedBy?: string;
  /** MON-009: de onde veio a etapa exibida — declarada, delegada ou inferida. */
  stageOrigin?: StageOrigin;
  /** MON-009: motivo curto da origem (nunca o texto do comando). */
  stageWhy?: string;
  /** MON-009: classe do comando shell (efeito observado, sem o texto). */
  shellClass?: ShellClass;
}

/** MON-009: origem da etapa exibida no monitor (nunca "suposta"). */
export type StageOrigin = 'declarada' | 'delegada' | 'inferida' | 'desconhecida' | 'humana';

/**
 * MON-009: classe de efeito de um comando `shell`. Tipo próprio para o contrato
 * do evento não depender do módulo do classificador.
 */
export type ShellClass = 'reading' | 'writing' | 'testing' | 'other';

/** O diretório temporário do sistema (resolvido), para reconhecer workspaces de teste. */
function tempRoots(): string[] {
  const roots = new Set<string>();
  for (const t of [os.tmpdir(), '/tmp', '/var/tmp']) {
    try {
      roots.add(path.resolve(t));
      roots.add(fs.realpathSync(t));
    } catch {
      // diretório inexistente nesta plataforma
    }
  }
  return [...roots];
}

/** O `cwd` está dentro do diretório temporário do sistema? (workspace de teste) */
export function isTempPath(cwd: string | undefined): boolean {
  if (!cwd) return false;
  const alvo = path.resolve(cwd);
  return tempRoots().some((t) => alvo === t || alvo.startsWith(t + path.sep));
}

/**
 * Classifica a origem de um evento (MON-007 CA-7). Usa o `source` gravado quando
 * existe; senão deduz de sinais conhecidos sem reescrever o arquivo:
 * modelo `fake-model`, provider de simulação, demanda `HU-SIM-*`/`SIM-*`/`DEMO-*`
 * ⇒ `simulated`; `cwd` no diretório temporário ⇒ `test`; o resto ⇒ `real`.
 */
export function classifyEventSource(event: Partial<AgentEvent>): EventSource {
  if (event.source && (EVENT_SOURCES as readonly string[]).includes(event.source)) return event.source;
  const trace = String(event.traceId ?? '');
  const agent = String(event.agentId ?? '');
  if (event.model === 'fake-model' || (event.provider && SIMULATED_PROVIDERS.has(event.provider))) return 'simulated';
  if (/^(HU-SIM|SIM-|DEMO-)/i.test(trace) || /@(HU-SIM|SIM-|DEMO-)/i.test(agent)) return 'simulated';
  if (isTempPath(event.cwd)) return 'test';
  return 'real';
}

/** Origem declarada pelo processo (scripts de simulação e o runner do check). */
function sourceFromEnv(): EventSource | undefined {
  const v = process.env.HARNESS_EVENT_SOURCE?.trim();
  return v && (EVENT_SOURCES as readonly string[]).includes(v) ? (v as EventSource) : undefined;
}

/**
 * Monta o evento de transição de etapa (o "fluxo") — sem LLM, 0 crédito.
 *
 * `agentId` = `flow@<traceId>`: um único "meta-agente" do fluxo por demanda,
 * que o escritório 3D usa para animar a travessia entre salas e a timeline.
 */
export function stageTransitionEvent(input: {
  traceId: string;
  from: string;
  to: string;
  state: StageState;
  actor?: StageActor;
  model?: string;
  provider?: string;
  approvedBy?: string;
}): AgentEvent {
  const { traceId, from, to, state } = input;
  const actor: StageActor = input.actor ?? 'agent';
  const phase: AgentPhase =
    state === 'done' || state === 'approved' || state === 'validated'
      ? 'done'
      : state === 'blocked'
        ? 'error'
        : 'waiting';
  return {
    v: 1,
    traceId,
    agentId: `flow@${traceId}`,
    parentId: null,
    squad: to,
    persona: from === to ? from : `${from}→${to}`,
    phase,
    at: new Date().toISOString(),
    ...(input.model ? { model: input.model } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.approvedBy ? { approvedBy: input.approvedBy } : {}),
    location: { room: to, desk: from },
    stage: { from, to, state },
    actor,
  };
}

/** Monta um `agentId` determinístico (persona@trace.squad). */
export function agentIdOf(persona: string, traceId: string, squad: string): string {
  return `${persona}@${traceId}.${squad}`;
}

/**
 * EventBus — `EventEmitter` do Node (sem dependência) que:
 *   - entrega o evento aos listeners (SSE vivo);
 *   - espelha cada evento em `.harness/logs/events.jsonl` (append).
 *
 * O escritor é opcional (`logPath`), para os testes não tocarem o disco.
 */
export class EventBus extends EventEmitter {
  private readonly logPath: string | null;
  /** Quando definido, emite CENTRALIZADO (central + espelho do projeto) para este cwd. */
  private readonly centralCwd: string | null;

  constructor(logPath?: string | null, opts: { centralCwd?: string } = {}) {
    super();
    this.logPath = logPath ?? null;
    this.centralCwd = opts.centralCwd ?? null;
  }

  /** Emite o evento para os listeners e o persiste no JSONL (tolerante a I/O). */
  emitAgent(event: AgentEvent): void {
    this.emit('agent', event);
    if (this.centralCwd) {
      emitAgentEvent(this.centralCwd, event);
      return;
    }
    if (this.logPath) writeEventLine(this.logPath, event);
  }
}

/** Append de uma linha JSON no arquivo de eventos (cria o diretório). */
export function writeEventLine(logPath: string, event: AgentEvent): void {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${JSON.stringify(event)}\n`, 'utf8');
    rotacionarSeGrande(logPath);
  } catch {
    // Observabilidade nunca pode derrubar a execução do harness.
  }
}

/**
 * Cap do JSONL de eventos: se o arquivo crescer além de `HARNESS_EVENTS_MAX_LINES`
 * (default 5000) linhas, mantém só as últimas N. Sem isso o replay/SSE do
 * dashboard carrega um arquivo crescente para sempre.
 *
 * O dashboard detecta a truncagem (ver `enviarNovos`: total < ultimoTamanho →
 * recomeça do zero) — por isso a rotação não silencia o SSE.
 */
export function rotacionarSeGrande(logPath: string): void {
  try {
    const limite = Number(process.env.HARNESS_EVENTS_MAX_LINES ?? 5000) || 5000;
    const conteudo = fs.readFileSync(logPath, 'utf8');
    const linhas = conteudo.split('\n').filter((l) => l.trim());
    if (linhas.length <= limite) return;
    const manter = linhas.slice(linhas.length - limite);
    fs.writeFileSync(logPath, `${manter.join('\n')}\n`, 'utf8');
  } catch {
    // rotação é housekeeping; nunca pode derrubar o hook/execução
  }
}

/**
 * Lê o JSONL de eventos (replay). Tolerante: linha malformada é ignorada —
 * o SSE nunca quebra por causa de um arquivo truncado.
 */
export function readEventLines(logPath: string): AgentEvent[] {
  try {
    if (!fs.existsSync(logPath)) return [];
    const linhas = fs.readFileSync(logPath, 'utf8').split('\n');
    const eventos: AgentEvent[] = [];
    for (const linha of linhas) {
      if (!linha.trim()) continue;
      try {
        const e = JSON.parse(linha) as AgentEvent;
        if (e && typeof e === 'object' && typeof e.agentId === 'string') eventos.push(e);
      } catch {
        // linha corrompida: segue adiante
      }
    }
    return eventos;
  } catch {
    return [];
  }
}

/** Caminho padrão do JSONL para um diretório de workspace (`.harness/logs/events.jsonl`). */
export function defaultEventLogPath(root: string): string {
  return path.join(root, '.harness', 'logs', 'events.jsonl');
}

/**
 * HARNESS HOME — o lugar CENTRAL do harness (por usuário), independente do
 * projeto. O harness é genérico: qualquer projeto alimenta o MESMO monitor.
 * `HARNESS_HOME` env permite redirecionar (testes/CI).
 */
export function harnessHome(): string {
  const env = process.env.HARNESS_HOME?.trim();
  if (env) return path.resolve(env);
  // import dinâmico não é possível em sync; `os.homedir()` é síncrono.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return path.join(process.env.HOME || process.env.USERPROFILE || '.', '.harness');
}

/** JSONL CENTRAL (SSOT do monitor, de qualquer projeto): `<HARNESS_HOME>/logs/events.jsonl`. */
export function centralEventLogPath(): string {
  return path.join(harnessHome(), 'logs', 'events.jsonl');
}

/** `project` de um cwd (basename) — o que a UI usa para separar projetos. */
export function projectOf(cwd: string): string {
  return path.basename(path.resolve(cwd || '.')) || 'projeto';
}

/**
 * Emite um evento no monitor de forma CENTRALIZADA:
 *   - grava no JSONL central (`<HARNESS_HOME>/logs/events.jsonl`) — sempre;
 *   - espelha no JSONL do projeto (`<cwd>/.harness/logs/events.jsonl`) — se existir
 *     `.harness/` no projeto (compat com quem lê o log local);
 *   - preenche `project`/`cwd` (quando ausentes) para a UI separar projetos.
 *
 * 0 crédito. Tolerante a I/O: nunca lança.
 */
export function emitAgentEvent(cwd: string, event: AgentEvent, opts: { project?: string } = {}): void {
  const project = opts.project ?? event.project ?? projectOf(cwd);
  const base: AgentEvent = {
    ...event,
    ...(event.project ? {} : { project }),
    ...(event.cwd ? {} : { cwd: path.resolve(cwd || '.') }),
  };
  // MON-007 RN-2: todo evento novo sai com a origem explícita.
  const enriquecido: AgentEvent = { ...base, source: event.source ?? sourceFromEnv() ?? classifyEventSource(base) };
  // Central primeiro (é o SSOT).
  writeEventLine(centralEventLogPath(), enriquecido);
  // Espelho por projeto (se o projeto tem .harness/).
  try {
    const local = defaultEventLogPath(cwd);
    if (fs.existsSync(path.dirname(path.dirname(local)))) {
      writeEventLine(local, enriquecido);
    }
  } catch {
    // espelho é opcional; central já gravou
  }
  // Ponte para o `agent-office-3d` (escritório 3D): fire-and-forget, no-op sem
  // config/serviço; NUNCA derruba nem atrasa o harness. Cobre também as
  // transições de etapa (`emitStageEvent`). Ver `src/monitor/OfficeBridge.ts`.
  sendOfficeEvent(enriquecido);
}

/**
 * Lê o JSONL central (para o dashboard). Tolerante: devolve [] se não existir.
 */
export function readCentralEventLines(): AgentEvent[] {
  return readEventLines(centralEventLogPath());
}

/** Caminho do estado do fluxo por demanda (última etapa vista por `traceId`). */
export function defaultFlowStatePath(root: string): string {
  return path.join(root, '.harness', 'logs', 'flow-state.json');
}

export interface FlowState {
  /** traceId → última etapa (squad) vista para essa demanda. */
  last: Record<string, string>;
}

/** Lê o estado do fluxo (tolerante: arquivo ausente/corrompido → vazio). */
export function readFlowState(root: string): FlowState {
  try {
    const raw = JSON.parse(fs.readFileSync(defaultFlowStatePath(root), 'utf8')) as Partial<FlowState>;
    return { last: raw && typeof raw.last === 'object' && raw.last ? raw.last : {} };
  } catch {
    return { last: {} };
  }
}

/** Grava o estado do fluxo (best-effort; nunca derruba a execução). */
export function writeFlowState(root: string, state: FlowState): void {
  try {
    const p = defaultFlowStatePath(root);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch {
    // observabilidade nunca derruba
  }
}

/**
 * Calcula a transição `from → to` para uma etapa que vai começar.
 * `from` = última etapa vista para o mesmo `traceId` (ou a própria `to` se é a
 * primeira). Usado pelo `runStage` para emitir `stage.start`/`stage.done`.
 */
export function nextStageTransition(root: string, traceId: string, to: string): { from: string; to: string } {
  const state = readFlowState(root);
  const from = state.last[traceId] ?? to;
  return { from, to };
}

/** Registra que a demanda `traceId` está agora na etapa `stage`. */
export function rememberStage(root: string, traceId: string, stage: string): void {
  const state = readFlowState(root);
  state.last[traceId] = stage;
  writeFlowState(root, state);
}

/**
 * Emite um evento de transição de etapa direto no JSONL do monitor (para
 * comandos que NÃO passam pelo `runStage`: `ai spec approve`, `ai verify ready`).
 *
 * Best-effort: nunca lança — observabilidade não derruba o comando.
 */
export function emitStageEvent(
  root: string,
  input: {
    traceId: string;
    from: string;
    to: string;
    state: StageState;
    actor: StageActor;
    model?: string;
    approvedBy?: string;
  },
): void {
  try {
    // CENTRALIZADO: monitor central (qualquer projeto) + espelho do projeto.
    emitAgentEvent(root, stageTransitionEvent(input));
  } catch {
    // observabilidade nunca derruba
  }
}
