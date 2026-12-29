import fs from 'node:fs';
import path from 'node:path';

/**
 * KiroUsage — o custo REAL do Kiro, lido do disco.
 *
 * POR QUE EXISTE: o harness media custo como `modelo x multiplicador` e chamava
 * isso de "proporcao, nao fatura". Era uma limitacao FALSA. O Kiro grava o
 * credito consumido por turno em `~/.kiro/sessions/**` — campo `metering_usage`,
 * `unit: "credit"`. Este modulo le esse numero.
 *
 * FONTES (em ordem de confianca):
 *   1. `sessao-kiro`  — `metering_usage` real do Kiro (este modulo);
 *   2. `estimativa`   — modelo x `agents.credits`, so quando (1) nao existe.
 *
 * O campo `fonte` acompanha cada valor: nunca somar os dois sem saber qual e qual.
 *
 * PRIVACIDADE: le apenas metering, modelo, tokens e tempo. Nunca prompt,
 * resposta ou conteudo de arquivo.
 *
 * Custo: zero credito. Le JSON e soma.
 */

export type FonteCredito = 'sessao-kiro' | 'estimativa' | 'nao-atribuido';

/** Etapas do fluxo do harness (as mesmas de `agents.byStage`). */
export type EtapaFluxo =
  | 'spec'
  | 'plan'
  | 'code'
  | 'qa'
  | 'audit'
  | 'review'
  | 'rework'
  | 'sync'
  | 'debug'
  | 'nao-atribuido'
  /** MON-009 CA-9: um turno cobre mais de uma etapa — exibido como está, sem rateio. */
  | 'misto';

export interface TurnoKiro {
  /** id da sessao (nome do arquivo). */
  sessao: string;
  /** diretorio onde a sessao rodou — casa com o workspace/subpasta da demanda. */
  cwd: string;
  /** modelo do turno (`auto`, `qwen3-coder-next`...). */
  modelo: string;
  /** credito real somado de `metering_usage` (unit: credit). */
  creditos: number;
  /** requisicoes do turno (`total_request_count`). */
  requisicoes: number;
  tokens: { entrada: number; saida: number; cacheLeitura: number; cacheEscrita: number };
  /** ISO do fim do turno (ou criacao da sessao como fallback). */
  fim?: string;
  /** duracao do turno em ms, quando registrada. */
  duracaoMs?: number;
  /** Razao de termino (`end_reason`), quando registrada. */
  fimMotivo?: string;
  /** Etapa atribuida (decisao b: dividir por etapa). */
  etapa?: EtapaFluxo;
  /** Persona/agente atribuido (decisao b: dividir por persona). */
  persona?: string;
  /** Como a atribuicao foi feita — para nao confundir medicao com inferencia. */
  atribuicao?: 'execucao' | 'persona' | 'modelo' | 'nao-atribuido';
  /** Titulo da sessao (costuma carregar o id da demanda: "HU 59151..."). */
  titulo?: string;
  /** Id de demanda extraido do titulo (`59151`, `RW-2026-001`), quando houver. */
  demanda?: string;
  /** MON-001: sessao pai (Kiro `parent_session_id`; null = sessao raiz). */
  parentSessionId?: string | null;
  /** MON-001: a sessao foi criada como subagente (`session_created_reason`). */
  subagente?: boolean;
  /** MON-001: agente da sessao (Kiro `session_state.agent_name`), quando houver. */
  agenteSessao?: string;
}

export interface UsoResumo {
  fonte: FonteCredito;
  creditos: number;
  turnos: number;
  requisicoes: number;
  porModelo: { modelo: string; creditos: number; turnos: number }[];
  porDia: { dia: string; creditos: number }[];
  porEtapa: { etapa: string; creditos: number; turnos: number }[];
  porPersona: { persona: string; creditos: number; turnos: number }[];
  porSubpasta: { subpasta: string; creditos: number }[];
  /** Credito por demanda (id extraido do titulo da sessao; "sem-id" quando nao ha). */
  porDemanda: { demanda: string; creditos: number; turnos: number }[];
  /** Sessoes com turnos mas sem `metering_usage` (nao e zero, e nao medido). */
  semMetering: number;
  /** Arquivos ilegiveis (JSON corrompido). */
  ilegiveis: number;
}

/** Raizes onde o Kiro grava sessao — `cli/` e os workspaces por hash. */
export function raizesDeSessao(home = process.env.HOME ?? ''): string[] {
  const base = path.join(home, '.kiro', 'sessions');
  if (!fs.existsSync(base)) return [];

  const saida: string[] = [];
  for (const entrada of fs.readdirSync(base, { withFileTypes: true })) {
    const alvo = path.join(base, entrada.name);
    if (entrada.isDirectory()) saida.push(alvo);
  }
  // `cli/` primeiro: e onde o Kiro CLI grava o metering no formato conhecido.
  return saida.sort((a, b) => (b.endsWith('/cli') ? 1 : 0) - (a.endsWith('/cli') ? 1 : 0));
}

/**
 * Soma o credito de um `metering_usage`.
 *
 * Aceita `credit` e `credits` (o Kiro usa os dois conforme a versao) e IGNORA
 * qualquer outra unidade: somar `tokens` como se fossem creditos inflaria o
 * total e destruiria a confianca no numero.
 */
export function creditosDe(metering: unknown): number {
  if (!Array.isArray(metering)) return 0;
  return metering.reduce((acc: number, m) => {
    const item = m as { value?: number; unit?: string; unitPlural?: string };
    const unidade = (item.unit ?? item.unitPlural ?? '').toLowerCase();
    if (!/^credits?$/.test(unidade)) return acc;
    return acc + (typeof item.value === 'number' ? item.value : 0);
  }, 0);
}

interface TurnoBruto {
  model?: string;
  metering_usage?: unknown;
  total_request_count?: number;
  input_token_count?: number;
  output_token_count?: number;
  cache_read_input_token_count?: number;
  cache_write_input_token_count?: number;
  end_timestamp?: string;
  turn_duration?: number;
  end_reason?: string;
}

/**
 * Converte um JSON de sessao em turnos.
 *
 * Tolera os dois formatos conhecidos: `cli/` com
 * `session_state.conversation_metadata.user_turn_metadatas` e o de workspace
 * por hash. O que nao casa devolve `[]` — quem chama conta como `ilegivel`.
 */
export function turnosDeSessao(
  bruto: {
    session_id?: string;
    cwd?: string;
    created_at?: string;
    session_created_reason?: string;
    parent_session_id?: string | null;
    session_state?: unknown;
    title?: string;
  },
  arquivo: string,
  excludeIds: string[] = [],
): TurnoKiro[] {
  const meta = (
    bruto.session_state as
      | { conversation_metadata?: { user_turn_metadatas?: TurnoBruto[] } }
      | undefined
  )?.conversation_metadata?.user_turn_metadatas;

  if (!Array.isArray(meta)) return [];

  const sessao = bruto.session_id ?? path.basename(arquivo, '.json');
  const cwd = bruto.cwd ?? '';
  const titulo = bruto.title ?? '';
  const demanda = demandaDe(titulo, excludeIds);

  const agentName = (
    (bruto.session_state as { agent_name?: string } | undefined)?.agent_name ?? undefined
  );

  return meta.map((t) => ({
    sessao,
    cwd,
    titulo: titulo || undefined,
    demanda,
    modelo: t.model ?? '(desconhecido)',
    creditos: creditosDe(t.metering_usage),
    requisicoes: t.total_request_count ?? 1,
    tokens: {
      entrada: t.input_token_count ?? 0,
      saida: t.output_token_count ?? 0,
      cacheLeitura: t.cache_read_input_token_count ?? 0,
      cacheEscrita: t.cache_write_input_token_count ?? 0,
    },
    fim: t.end_timestamp ?? bruto.created_at,
    duracaoMs: t.turn_duration,
    fimMotivo: t.end_reason,
    // MON-001: hierarquia pai->filho das sessoes do Kiro (subagentes).
    parentSessionId: bruto.parent_session_id ?? null,
    subagente: bruto.session_created_reason === 'subagent',
    ...(agentName ? { agenteSessao: agentName } : {}),
  }));
}

/** MON-001: no da arvore de sessoes do Kiro (pai -> subagentes). */
export interface SessaoKiro {
  sessao: string;
  parentSessionId: string | null;
  subagente: boolean;
  agenteSessao?: string;
  titulo?: string;
  demanda?: string;
}

/**
 * MON-001: le a hierarquia de sessoes do Kiro (`parent_session_id`) — 95
 * sessoes reais no disco tem pai. Devolve `pais` (filho -> pai), `filhos`
 * (pai -> [filho]) e `sessoes` (lista com o no). Tolerante a sessao ruim.
 */
export function relacoesDeSessao(home = process.env.HOME ?? ''): {
  sessoes: SessaoKiro[];
  pais: Record<string, string | null>;
  filhos: Record<string, string[]>;
} {
  const sessoes: SessaoKiro[] = [];
  const pais: Record<string, string | null> = {};
  const filhos: Record<string, string[]> = {};

  for (const raiz of raizesDeSessao(home)) {
    let arquivos: string[] = [];
    try {
      arquivos = fs.readdirSync(raiz).filter((f) => f.endsWith('.json'));
    } catch {
      continue;
    }
    for (const arquivo of arquivos) {
      let bruto: {
        session_id?: string;
        parent_session_id?: string | null;
        session_created_reason?: string;
        session_state?: { agent_name?: string };
        title?: string;
      };
      try {
        bruto = JSON.parse(fs.readFileSync(path.join(raiz, arquivo), 'utf8'));
      } catch {
        continue;
      }
      const id = bruto.session_id ?? path.basename(arquivo, '.json');
      const pai = bruto.parent_session_id ?? null;
      sessoes.push({
        sessao: id,
        parentSessionId: pai,
        subagente: bruto.session_created_reason === 'subagent',
        ...(bruto.session_state?.agent_name ? { agenteSessao: bruto.session_state.agent_name } : {}),
        ...(bruto.title ? { titulo: bruto.title } : {}),
        ...(bruto.title ? { demanda: demandaDe(bruto.title) } : {}),
      });
      pais[id] = pai;
      if (pai) (filhos[pai] ??= []).push(id);
    }
  }

  return { sessoes, pais, filhos };
}

/**
 * Extrai o id de demanda do titulo da sessao do Kiro.
 * Casos reais: "Auditoria HU 46339" → 46339; "HU 59151: Validação..." → 59151;
 * "RW-2026-001" → RW-2026-001. Sem id: retorna undefined (nunca chuta).
 */
export function demandaDe(titulo: string, excludeIds: string[] = []): string | undefined {
  const excluidos = new Set(excludeIds.map((s) => s.trim()).filter(Boolean));
  const rw = /\bRW-\d{4}-\d{3,}\b/i.exec(titulo);
  if (rw?.[0]) {
    const v = rw[0].toUpperCase();
    return excluidos.has(v) ? undefined : v;
  }
  // id de 4-6 digitos (HU/HC/Improvement/Ticket) — evita ano (2026) e data.
  const m = /\b(\d{4,6})\b/.exec(titulo);
  if (m?.[1] && m[1] !== String(new Date().getFullYear())) {
    return excluidos.has(m[1]) ? undefined : m[1];
  }
  return undefined;
}

export interface LerTurnosOpts {
  /**
   * Prefixo de diretorio. Casa a raiz E as subpastas (decisao do mantenedor):
   * `/Documents/IN` pega `/IN`, `/IN/sin.backend`, `/IN/sin.frontend`...
   */
  workspacePrefixo?: string;
  /** So turnos com fim >= esta data (ISO ou `YYYY-MM-DD`). */
  desde?: string;
  /** So turnos com fim <= esta data. */
  ate?: string;
  /** Uma sessao especifica. */
  sessao?: string;
  /** Raiz alternativa (testes). */
  home?: string;
  /** U6: IDs do alvo que NÃO viram demanda (viram `sem-id`). */
  excludeIds?: string[];
}

export interface LerTurnosResult {
  turnos: TurnoKiro[];
  /** Sessoes com turnos mas sem metering — nao e zero, e nao medido. */
  semMetering: number;
  /** Arquivos que nao puderam ser lidos/parseados. */
  ilegiveis: number;
}

/** `casa('/IN/sin.backend')` quando o prefixo e `/IN` (raiz e subpastas). */
export function casaPrefixo(cwd: string, prefixo: string): boolean {
  const alvo = path.normalize(prefixo).replace(/\/$/, '');
  const dir = path.normalize(cwd).replace(/\/$/, '');
  return dir === alvo || dir.startsWith(`${alvo}${path.sep}`);
}

/** Le todas as sessoes do Kiro e devolve os turnos filtrados. */
export function lerTurnos(opts: LerTurnosOpts = {}): LerTurnosResult {
  const turnos: TurnoKiro[] = [];
  let semMetering = 0;
  let ilegiveis = 0;

  for (const raiz of raizesDeSessao(opts.home)) {
    let arquivos: string[] = [];
    try {
      arquivos = fs.readdirSync(raiz).filter((f) => f.endsWith('.json'));
    } catch {
      continue;
    }

    for (const arquivo of arquivos) {
      if (opts.sessao && !arquivo.includes(opts.sessao)) continue;

      let bruto: Parameters<typeof turnosDeSessao>[0];
      try {
        bruto = JSON.parse(fs.readFileSync(path.join(raiz, arquivo), 'utf8'));
      } catch {
        ilegiveis++;
        continue;
      }

      const doArquivo = turnosDeSessao(bruto, arquivo, opts.excludeIds ?? []);
      if (doArquivo.length === 0) continue;

      // Sessao que rodou mas nao mediu: registra como nao medido, nunca como 0.
      if (doArquivo.every((t) => t.creditos === 0)) {
        semMetering++;
        continue;
      }

      for (const t of doArquivo) {
        if (opts.workspacePrefixo && !casaPrefixo(t.cwd, opts.workspacePrefixo)) continue;
        if (opts.desde && (t.fim ?? '') < opts.desde) continue;
        if (opts.ate && (t.fim ?? '') > opts.ate) continue;
        turnos.push(t);
      }
    }
  }

  return { turnos, semMetering, ilegiveis };
}

/** Janela de uma etapa registrada pelo harness, para atribuir o turno. */
export interface JanelaExecucao {
  etapa: EtapaFluxo;
  persona?: string;
  inicio: string;
  fim: string;
}

/** Modelo que so aparece em etapa de julgamento (heuristica declarada). */
const MODELO_ETAPA: Record<string, EtapaFluxo> = {
  'claude-opus-5.5': 'spec',
  'claude-opus-5': 'spec',
  'gpt-5.6-terra': 'plan',
  'gpt-5.6-luna': 'review',
  'glm-5': 'qa',
  'qwen3-coder-next': 'code',
  'deepseek-3.2': 'debug',
};

/**
 * Atribui cada turno a uma etapa e a uma persona (decisao do mantenedor).
 *
 * ORDEM — do mais confiavel ao menos:
 *   1. `execucao`: o turno cai dentro da janela de uma etapa que o harness
 *      registrou. E medicao, nao palpite.
 *   2. `persona`: agente/persona da sessao (`harness-audit`, `harness-spec`...).
 *   3. `modelo`: heuristica por modelo (declarada em `MODELO_ETAPA`).
 *   4. `nao-atribuido`: nada casou. O credito entra no total e e DITO que nao
 *      foi atribuido — chutar contaminaria o custo por etapa.
 */
export function atribuirEtapa(turnos: TurnoKiro[], janelas: JanelaExecucao[]): TurnoKiro[] {
  const ordenadas = [...janelas].sort((a, b) => a.inicio.localeCompare(b.inicio));

  return turnos.map((t) => {
    const fim = t.fim ?? '';

    if (fim) {
      // MON-009 CA-9: um turno que cobre MAIS de uma etapa e `misto` — o credito
      // e exibido como está, sem rateio. O `find` antigo escolhia a primeira.
      const dentro = ordenadas.filter((j) => fim >= j.inicio && fim <= j.fim);
      const etapas = [...new Set(dentro.map((j) => j.etapa))];
      if (etapas.length > 1) {
        return { ...t, etapa: 'misto', persona: 'misto', atribuicao: 'execucao' };
      }
      const unica = dentro[0];
      if (unica) return { ...t, etapa: unica.etapa, persona: unica.persona, atribuicao: 'execucao' };
    }

    const daPersona = personaDaSessao(t.sessao);
    if (daPersona) return { ...t, etapa: daPersona.etapa, persona: daPersona.persona, atribuicao: 'persona' };

    const doModelo = MODELO_ETAPA[t.modelo];
    if (doModelo) return { ...t, etapa: doModelo, atribuicao: 'modelo' };

    return { ...t, etapa: 'nao-atribuido', atribuicao: 'nao-atribuido' };
  });
}

/**
 * Persona pelo nome da sessao, quando o Kiro grava `session_created_reason`
 * ou quando a sessao e de um agente `harness-*` (que nomeia a etapa).
 */
function personaDaSessao(sessao: string): { etapa: EtapaFluxo; persona: string } | null {
  const s = sessao.toLowerCase();
  const pares: [RegExp, EtapaFluxo, string][] = [
    [/harness-spec|project-manager/, 'spec', 'project-manager'],
    [/harness-plan|technical-planner/, 'plan', 'technical-planner'],
    [/harness-code|developer/, 'code', 'developer'],
    [/harness-qa|test-engineer/, 'qa', 'test-engineer'],
    [/harness-review|code-reviewer/, 'review', 'code-reviewer'],
    [/harness-rework|techlead/, 'rework', 'techlead'],
    [/harness-sync/, 'sync', 'sync'],
    [/harness-debug|context-gatherer/, 'debug', 'context-gatherer'],
    [/auditoria-in|harness-audit/, 'audit', 'auditor'],
  ];

  for (const [re, etapa, persona] of pares) if (re.test(s)) return { etapa, persona };
  return null;
}

/** Agrega os turnos nas visoes do relatorio. */
/**
 * Le as janelas de execucao registradas pelo harness (`.harness/audit/windows.json`)
 * e as converte em `JanelaExecucao` — e o que da `atribuicao: 'execucao'` ao
 * turno da auditoria (antes tudo caia em `nao-atribuido`, US 70691 16/12/2026).
 *
 * Tolerante: arquivo ausente ou malformado devolve `[]` (nunca quebra o cost).
 */
export function loadWindows(root: string): JanelaExecucao[] {
  const arquivo = path.join(root, '.harness', 'audit', 'windows.json');
  try {
    if (!fs.existsSync(arquivo)) return [];
    const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as unknown;
    if (!Array.isArray(bruto)) return [];
    return bruto
      .filter((j): j is { etapa?: string; persona?: string; inicio?: string; fim?: string } => !!j && typeof j === 'object')
      .filter((j) => typeof j.etapa === 'string' && typeof j.inicio === 'string' && typeof j.fim === 'string')
      .map((j) => ({ etapa: j.etapa as EtapaFluxo, persona: j.persona, inicio: j.inicio as string, fim: j.fim as string }));
  } catch {
    return [];
  }
}

export function resumirUso(
  turnos: TurnoKiro[],
  extra: { semMetering?: number; ilegiveis?: number; workspacePrefixo?: string } = {},
): UsoResumo {
  const soma = <T extends { creditos: number }>(itens: T[]): number => itens.reduce((a, i) => a + i.creditos, 0);

  const agrupa = <K extends string>(
    chave: (t: TurnoKiro) => K,
    extrair: (t: TurnoKiro) => { creditos: number; turnos: number; rotulo: K },
  ) => {
    const mapa = new Map<K, { creditos: number; turnos: number }>();
    for (const t of turnos) {
      const { rotulo, creditos, turnos: n } = extrair(t);
      const atual = mapa.get(rotulo) ?? { creditos: 0, turnos: 0 };
      mapa.set(rotulo, { creditos: atual.creditos + creditos, turnos: atual.turnos + n });
    }
    return mapa;
  };

  const porModelo = [...agrupa((t) => t.modelo, (t) => ({ creditos: t.creditos, turnos: 1, rotulo: t.modelo }))]
    .map(([modelo, v]) => ({ modelo, ...v }))
    .sort((a, b) => b.creditos - a.creditos);

  const porEtapa = [...agrupa((t) => (t.etapa ?? 'nao-atribuido') as string, (t) => ({ creditos: t.creditos, turnos: 1, rotulo: (t.etapa ?? 'nao-atribuido') as string }))]
    .map(([etapa, v]) => ({ etapa, ...v }))
    .sort((a, b) => b.creditos - a.creditos);

  const porPersona = [...agrupa((t) => t.persona ?? 'nao-atribuido', (t) => ({ creditos: t.creditos, turnos: 1, rotulo: t.persona ?? 'nao-atribuido' }))]
    .map(([persona, v]) => ({ persona, ...v }))
    .sort((a, b) => b.creditos - a.creditos);

  // Subpasta: relativo ao prefixo, quando houver (decisao a).
  const porSubpastaMap = new Map<string, number>();
  for (const t of turnos) {
    const prefixo = extra.workspacePrefixo;
    let rotulo = t.cwd || '(sem cwd)';
    if (prefixo && casaPrefixo(t.cwd, prefixo)) {
      const rel = path.relative(path.normalize(prefixo), path.normalize(t.cwd));
      rotulo = rel === '' ? '(raiz)' : rel.split(path.sep)[0] ?? '(raiz)';
    }
    porSubpastaMap.set(rotulo, (porSubpastaMap.get(rotulo) ?? 0) + t.creditos);
  }
  const porSubpasta = [...porSubpastaMap.entries()]
    .map(([subpasta, creditos]) => ({ subpasta, creditos }))
    .sort((a, b) => b.creditos - a.creditos);

  // Demanda: id extraido do titulo da sessao ("HU 59151" → 59151).
  const porDemandaMap = new Map<string, { creditos: number; turnos: number }>();
  for (const t of turnos) {
    const chave = t.demanda ?? 'sem-id';
    const atual = porDemandaMap.get(chave) ?? { creditos: 0, turnos: 0 };
    porDemandaMap.set(chave, { creditos: atual.creditos + t.creditos, turnos: atual.turnos + 1 });
  }
  const porDemanda = [...porDemandaMap.entries()]
    .map(([demanda, v]) => ({ demanda, ...v }))
    .sort((a, b) => b.creditos - a.creditos);

  const porDiaMap = new Map<string, number>();
  for (const t of turnos) {
    const dia = (t.fim ?? '').slice(0, 10) || '(sem data)';
    porDiaMap.set(dia, (porDiaMap.get(dia) ?? 0) + t.creditos);
  }
  const porDia = [...porDiaMap.entries()]
    .map(([dia, creditos]) => ({ dia, creditos }))
    .sort((a, b) => a.dia.localeCompare(b.dia));

  return {
    fonte: turnos.length > 0 ? 'sessao-kiro' : 'nao-atribuido',
    creditos: Number(soma(turnos).toFixed(4)),
    turnos: turnos.length,
    requisicoes: turnos.reduce((a, t) => a + t.requisicoes, 0),
    porModelo,
    porDia,
    porEtapa,
    porPersona,
    porSubpasta,
    porDemanda,
    semMetering: extra.semMetering ?? 0,
    ilegiveis: extra.ilegiveis ?? 0,
  };
}

/** Renderiza o relatorio do custo REAL do Kiro. */
export function renderUsoKiro(uso: UsoResumo, escopo?: string): string {
  const l: string[] = [];
  const fmt = (n: number) => n.toFixed(2).padStart(9);

  l.push('');
  l.push(`── Custo REAL do Kiro${escopo ? ` · ${escopo}` : ''}`);
  l.push(`   fontes: metering_usage em ~/.kiro/sessions (credito medido, nao estimado)`);
  l.push(`   total: ${fmt(uso.creditos)} credito(s) em ${uso.turnos} turno(s) / ${uso.requisicoes} requisicao(oes)`);

  if (uso.turnos === 0) {
    l.push('   (nenhum turno com metering no escopo — nada medido, nada inventado)');
    if (uso.semMetering > 0) l.push(`   ! ${uso.semMetering} sessao(oes) rodaram sem metering (nao medido)`);
    if (uso.ilegiveis > 0) l.push(`   ! ${uso.ilegiveis} arquivo(s) ilegiveis`);
    l.push('');
    return l.join('\n');
  }

  if (uso.porEtapa.length > 0) {
    l.push('');
    l.push('   por etapa:');
    for (const e of uso.porEtapa) l.push(`     ${e.etapa.padEnd(16)} ${fmt(e.creditos)}  (${e.turnos} turno(s))`);
  }

  if (uso.porPersona.length > 0) {
    l.push('');
    l.push('   por persona:');
    for (const p of uso.porPersona) l.push(`     ${p.persona.padEnd(20)} ${fmt(p.creditos)}  (${p.turnos} turno(s))`);
  }

  if (uso.porModelo.length > 0) {
    l.push('');
    l.push('   por modelo:');
    for (const m of uso.porModelo) l.push(`     ${m.modelo.padEnd(20)} ${fmt(m.creditos)}  (${m.turnos} turno(s))`);
  }

  if (uso.porSubpasta.length > 1) {
    l.push('');
    l.push('   por subpasta:');
    for (const s of uso.porSubpasta) l.push(`     ${s.subpasta.padEnd(20)} ${fmt(s.creditos)}`);
  }

  if (uso.porDia.length > 0) {
    l.push('');
    l.push('   por dia:');
    for (const d of uso.porDia.slice(-10)) l.push(`     ${d.dia.padEnd(12)} ${fmt(d.creditos)}`);
  }

  // Demanda: id extraido do titulo da sessao ("HU 59151" → 59151).
  if (uso.porDemanda.length > 0) {
    l.push('');
    l.push('   por demanda (id do titulo da sessao):');
    for (const d of uso.porDemanda.slice(0, 15)) {
      l.push(`     ${d.demanda.padEnd(16)} ${fmt(d.creditos)}  (${d.turnos} turno(s))`);
    }
  }

  const semAtribuir = uso.porEtapa.find((e) => e.etapa === 'nao-atribuido');
  if (semAtribuir && semAtribuir.creditos > 0) {
    l.push('');
    l.push(`   ! ${fmt(semAtribuir.creditos)} credito(s) sem etapa atribuida (${semAtribuir.turnos} turno(s)) —`);
    l.push('     janela ambigua: atribuir por chute contaminaria o custo por etapa.');
  }

  if (uso.semMetering > 0) l.push(`   ! ${uso.semMetering} sessao(oes) rodaram sem metering (nao medido, nao zero)`);
  if (uso.ilegiveis > 0) l.push(`   ! ${uso.ilegiveis} arquivo(s) de sessao ilegiveis`);

  l.push('');
  return l.join('\n');
}
