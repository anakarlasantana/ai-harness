import { classifyEventSource, isTempPath, type AgentEvent, type EventSource } from '../core/AgentEvent.js';

/**
 * MonitorView — o que a tela do monitor mostra, calculado no servidor (MON-008).
 *
 * POR QUE existe: a tela misturava trabalho real com simulação e teste, e o
 * usuário precisava clicar em cada avatar para saber o que estava acontecendo.
 * Aqui ficam as regras de apresentação como funções puras (testáveis sem
 * navegador): o que é visível, o painel "Agora" e a linha do tempo de uma
 * demanda. O HTML só desenha o que estas funções devolvem.
 *
 * 0 crédito, só leitura: nada aqui escreve no log.
 */

export interface ViewFilter {
  /** mostra também `simulated` e `test` (marcados com selo na tela). */
  includeSimulated?: boolean;
  /** só eventos deste projeto ('' = todos). */
  project?: string;
}

/** Evento com a origem resolvida (gravada ou classificada na leitura). */
export type ViewEvent = AgentEvent & { source: EventSource };

/** Meta-agentes do fluxo (transição de etapa): alimentam a linha do tempo, não viram avatar. */
export function isMetaAgent(agentId: string | undefined): boolean {
  return /^(flow|stage)@/.test(String(agentId ?? ''));
}

const TERMINAIS = new Set(['done', 'error']);

/**
 * Eventos visíveis com o filtro (MON-008 CA-1): por padrão só `real` e fora do
 * diretório temporário; `includeSimulated` mostra o resto com a origem marcada.
 */
export function visibleEvents(events: AgentEvent[], filter: ViewFilter = {}): ViewEvent[] {
  const saida: ViewEvent[] = [];
  for (const e of events) {
    const source = classifyEventSource(e);
    if (!filter.includeSimulated && (source !== 'real' || isTempPath(e.cwd))) continue;
    if (filter.project && e.project && e.project !== filter.project) continue;
    saida.push({ ...e, source });
  }
  return saida;
}

/** Projetos presentes nos eventos visíveis (o filtro não lista pasta temporária por padrão). */
export function visibleProjects(events: AgentEvent[], filter: ViewFilter = {}): string[] {
  const nomes = visibleEvents(events, { ...filter, project: '' })
    .map((e) => e.project)
    .filter((p): p is string => typeof p === 'string' && p.length > 0);
  return [...new Set(nomes)].sort();
}

export interface NowItem {
  agentId: string;
  project: string;
  provider: string;
  traceId: string;
  stage: string;
  persona: string;
  model: string;
  phase: string;
  tool: string;
  startedAt: string;
  lastAt: string;
  elapsedMs: number;
  source: EventSource;
  parentId: string | null;
  error?: string;
  /** MON-009: de onde veio a etapa (`declarada` | `delegada` | `inferida` | `desconhecida`). */
  stageOrigin?: string;
  /** MON-009: motivo curto da origem. */
  stageWhy?: string;
  /** MON-009: classe de efeito do último comando shell (sem o texto). */
  shellClass?: string;
  /** MON-009: o chat agiu na etapa sem delegar a um agente de etapa. */
  semDelegacao?: boolean;
  /** MON-009: contagem de arquivos escritos/observados na sessão, quando houver. */
  toolCount?: number;
}

export interface NowOptions {
  /** instante de referência (ms). */
  now?: number;
  /** sem evento há mais que isso, o agente não está "agora" (default 15 min). */
  activeMs?: number;
  /** quanto tempo uma falha continua no painel (default 30 min). */
  errorMs?: number;
}

/**
 * Painel "Agora" (MON-008 CA-2 e CA-5): um item por agente ativo, com tudo o
 * que o usuário precisa sem clicar. Ativo = último evento não terminal e recente.
 * Falha recente também aparece, com o motivo e a etapa.
 */
export function nowPanel(events: ViewEvent[], opts: NowOptions = {}): NowItem[] {
  const agora = opts.now ?? Date.now();
  const activeMs = opts.activeMs ?? 15 * 60_000;
  const errorMs = opts.errorMs ?? 30 * 60_000;
  const inicio = new Map<string, string>();
  const ultimo = new Map<string, ViewEvent>();
  const ultimaFerramenta = new Map<string, string>();
  // MON-009: quem delega a um agente de etapa nesta janela (parentId de um evento delegado).
  const delegou = new Set<string>();
  const alertas = new Map<string, ViewEvent>(); // MON-010 CA-7: alerta por regra|etapa

  for (const e of events) {
    if (!e.agentId) continue;
    // MON-010 CA-7: alerta de fluxo (flow@ com persona `alerta:<regra>`) é
    // deduplicado por regra+etapa: a tela mostra UMA vez, não uma por evento.
    if (isMetaAgent(e.agentId)) {
      const m = /^alerta:(.+)$/.exec(String(e.persona ?? ''));
      if (m) alertas.set(`${m[1]}|${e.squad}`, e);
      continue;
    }
    const anterior = ultimo.get(e.agentId);
    if (!anterior || TERMINAIS.has(anterior.phase)) inicio.set(e.agentId, e.at);
    if (e.tool) ultimaFerramenta.set(e.agentId, e.tool);
    if (e.parentId && e.stageOrigin === 'delegada') delegou.add(e.parentId);
    ultimo.set(e.agentId, e);
  }

  const itens: NowItem[] = [];
  for (const [agentId, e] of ultimo) {
    const t = Date.parse(e.at);
    const idade = Number.isFinite(t) ? agora - t : Infinity;
    const ativo = !TERMINAIS.has(e.phase) && idade <= activeMs;
    const falhaRecente = e.phase === 'error' && idade <= errorMs;
    if (!ativo && !falhaRecente) continue;
    const comecou = inicio.get(agentId) ?? e.at;
    const t0 = Date.parse(comecou);
    itens.push({
      agentId,
      project: e.project ?? '',
      provider: e.provider ?? '',
      traceId: e.traceId,
      stage: e.squad,
      persona: e.persona,
      model: e.model ?? '',
      phase: e.phase,
      tool: ultimaFerramenta.get(agentId) ?? '',
      startedAt: comecou,
      lastAt: e.at,
      elapsedMs: Number.isFinite(t0) ? Math.max(0, agora - t0) : 0,
      source: e.source,
      parentId: e.parentId ?? null,
      ...(e.error ? { error: e.error } : {}),
      ...(e.stageOrigin ? { stageOrigin: e.stageOrigin } : {}),
      ...(e.stageWhy ? { stageWhy: e.stageWhy } : {}),
      ...(e.shellClass ? { shellClass: e.shellClass } : {}),
      // RN-8: o chat agiu numa etapa (inferida) e não delegou a um agente de etapa.
      ...(e.stageOrigin === 'inferida' && !delegou.has(agentId) ? { semDelegacao: true } : {}),
    });
  }
  // MON-010 CA-7: um item por alerta distinto (regra|etapa), recente.
  for (const e of alertas.values()) {
    const t = Date.parse(e.at);
    const idade = Number.isFinite(t) ? agora - t : Infinity;
    if (idade > errorMs) continue;
    itens.push({
      agentId: e.agentId,
      project: e.project ?? '',
      provider: e.provider ?? '',
      traceId: e.traceId,
      stage: e.squad,
      persona: e.persona,
      model: e.model ?? '',
      phase: e.phase,
      tool: '',
      startedAt: e.at,
      lastAt: e.at,
      elapsedMs: 0,
      source: e.source,
      parentId: e.parentId ?? null,
      ...(e.error ? { error: e.error } : {}),
    });
  }
  // Falhas primeiro (pedem ação), depois o mais recente.
  return itens.sort((a, b) => {
    if ((a.phase === 'error') !== (b.phase === 'error')) return a.phase === 'error' ? -1 : 1;
    return b.lastAt.localeCompare(a.lastAt);
  });
}

export interface TimelineStep {
  stage: string;
  state: string;
  actor: string;
  at: string;
  model?: string;
  approvedBy?: string;
}

export interface TimelineEntry {
  at: string;
  agentId: string;
  persona: string;
  stage: string;
  phase: string;
  tool?: string;
  error?: string;
}

export interface Timeline {
  traceId: string;
  steps: TimelineStep[];
  events: TimelineEntry[];
  /** custo medido (RN-7): só soma `metrics.credits` gravado; sem medição = null. */
  credits: number | null;
  source: EventSource | 'misto';
}

/**
 * Linha do tempo de uma demanda (MON-008 CA-3): etapas na ordem em que
 * começaram (com o estado final e quem aprovou o gate) e os eventos recentes.
 */
export function timelineOf(events: ViewEvent[], traceId: string, maxEvents = 40): Timeline {
  const doTrace = events.filter((e) => e.traceId === traceId);
  const steps: TimelineStep[] = [];
  const porEtapa = new Map<string, TimelineStep>();
  let creditos = 0;
  let medido = false;
  const origens = new Set<EventSource>();

  for (const e of doTrace) {
    origens.add(e.source);
    if (typeof e.metrics?.credits === 'number') {
      creditos += e.metrics.credits;
      medido = true;
    }
    if (!e.stage) continue;
    const atual = porEtapa.get(e.stage.to);
    const passo: TimelineStep = {
      stage: e.stage.to,
      state: e.stage.state,
      actor: e.actor ?? 'agent',
      at: e.at,
      ...(e.model ? { model: e.model } : {}),
      ...(e.approvedBy ? { approvedBy: e.approvedBy } : {}),
    };
    if (!atual) {
      porEtapa.set(passo.stage, passo);
      steps.push(passo);
    } else {
      Object.assign(atual, passo, { at: atual.at });
    }
  }

  const eventos: TimelineEntry[] = doTrace
    .filter((e) => !isMetaAgent(e.agentId))
    .slice(-maxEvents)
    .map((e) => ({
      at: e.at,
      agentId: e.agentId,
      persona: e.persona,
      stage: e.squad,
      phase: e.phase,
      ...(e.tool ? { tool: e.tool } : {}),
      ...(e.error ? { error: e.error } : {}),
    }));

  return {
    traceId,
    steps,
    events: eventos,
    credits: medido ? creditos : null,
    source: origens.size === 1 ? [...origens][0]! : origens.size === 0 ? 'real' : 'misto',
  };
}
