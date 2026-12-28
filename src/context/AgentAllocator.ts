import type { StageName } from './stages.js';
import type { KiroDemandType } from '../spec/KiroSpec.js';

/**
 * AgentAllocator — quem faz o quê, e com qual modelo.
 *
 * PROBLEMA: gastar o modelo caro em tarefa mecânica queima crédito sem ganho;
 * usar o barato em decisão de arquitetura gera retrabalho — que também custa.
 *
 * SOLUÇÃO: alocação **declarativa** (`.harness/context.json → agents`). O
 * harness lê o catálogo que o alvo declarou e resolve, para cada etapa, qual
 * agente e qual modelo usar. Nenhum nome de modelo é embutido no código: o
 * harness não sabe se o alvo usa Kiro, OpenAI ou Claude.
 *
 * TRAVA DE QUALIDADE (Lauren Tan, "All Code Is Slop", 15:32):
 *   "if your inner coding loop produces slop, then automating that loop just
 *    produces more slop, and you need to throw more and more tokens at the
 *    problem"
 *
 * Economia só vale onde a verificação sustenta. Por isso:
 *   1. etapa de JULGAMENTO nunca desce para `fast`;
 *   2. lição incompleta pendente impede `fast` no `code`.
 *
 * Precedência: override > byDemand > byStage > models > defaultModel.
 */

export type CostTier = 'strong' | 'balanced' | 'fast';

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface SpecialistRoleConfig {
  /** Nome curto do agente (ex.: `security-auditor`) — casa com `STAGE_CONFIG.specialists`. */
  agent?: string;
  /** Modelo PRÓPRIO do especialista. Ausente = herda o modelo do primário. */
  model?: string;
  tier?: CostTier;
  effort?: EffortLevel;
  /** Pode usar MCP/tools (default false: texto e barato). */
  enableTools?: boolean;
}

export interface AgentRoleConfig {
  agent?: string;
  model?: string;
  tier?: CostTier;
  /** Esforco de raciocinio (Kiro). Menos esforco = menos credito. */
  effort?: EffortLevel;
  why?: string;
  /** Especialistas do fan-out da etapa (modelo próprio de cada um). */
  specialists?: SpecialistRoleConfig[];
}

export interface AgentsConfig {
  byStage?: Partial<Record<StageName, AgentRoleConfig>>;
  byDemand?: Partial<Record<KiroDemandType, Partial<Record<StageName, AgentRoleConfig>>>>;
  catalog?: string[];
  /** Multiplicador de crédito por modelo (`qwen3-coder-next: 0.05`). */
  credits?: Record<string, number>;
  /**
   * Servidores MCP (nomes do `mcp.json` do Kiro) cujas ferramentas entram em `tools` do orquestrador e dos
   * agentes de etapa, como `@servidor`. `includeMcpJson` só carrega os servidores: sem listar aqui o agente
   * não recebe nenhuma ferramenta de MCP na sessão. Ausente → nenhum (comportamento anterior).
   */
  mcpServers?: string[];
  /** Por etapa: substitui `mcpServers` naquela etapa (lista vazia = nenhum MCP, para economizar prompt). */
  mcpServersByStage?: Partial<Record<StageName, string[]>>;
  /** CLN-001: modelo do agente orquestrador (ausente → herda `byStage.plan`). */
  orchestrator?: { model?: string; agent?: string };
}

export interface Allocation {
  stage: StageName;
  agent?: string;
  model?: string;
  tier: CostTier;
  effort?: EffortLevel;
  /** Especialista pode usar MCP/tools (default false). */
  enableTools?: boolean;
  source: string;
  /** Ajuste aplicado pela trava (vai para o relatório). */
  adjusted?: string;
}

/**
 * Etapas que julgam ou decidem. Errar aqui contamina tudo depois.
 */
export const JUDGEMENT_STAGES: StageName[] = [
  'spec',
  'plan',
  'review',
  'rework',
  'ship',
  'constraints',
  'design',
  'design-review',
  'audit',
];

export class AgentAllocator {
  constructor(
    private readonly config: AgentsConfig = {},
    private readonly legacyModels: Record<string, string> = {},
    private readonly legacyDefault?: string,
  ) {}

  /**
   * Resolve agente/modelo para uma etapa.
   *
   * `incompleteLessons` (lições sem prevenção) trava a economia: enquanto houver
   * dívida de verificação, o `code` não desce para o modelo mais barato.
   */
  allocate(
    stage: StageName,
    demand?: KiroDemandType,
    options: { override?: AgentRoleConfig; incompleteLessons?: number } = {},
  ): Allocation {
    const doTipo = demand ? this.config.byDemand?.[demand]?.[stage] : undefined;
    const daEtapa = this.config.byStage?.[stage];
    const legado = this.legacyModels[stage] ?? this.legacyDefault;

    let escolhido: AgentRoleConfig | undefined;
    let source = 'default';

    if (options.override) {
      escolhido = options.override;
      source = 'override';
    } else if (doTipo) {
      escolhido = doTipo;
      source = `byDemand:${demand}`;
    } else if (daEtapa) {
      escolhido = daEtapa;
      source = 'byStage';
    } else if (legado) {
      escolhido = { model: legado };
      source = 'models';
    }

    const aplicado = this.applyQualityLock(stage, escolhido?.tier, options.incompleteLessons);

    return {
      stage,
      agent: escolhido?.agent,
      model: escolhido?.model,
      tier: aplicado.tier,
      effort: this.effortFor(stage, escolhido?.effort),
      source,
      adjusted: aplicado.adjusted,
    };
  }

  /**
   * Esforco de raciocinio. Etapa de julgamento nunca sai com esforco baixo:
   * economizar raciocinio onde se decide custa retrabalho depois.
   */
  effortFor(stage: StageName, declarado?: EffortLevel): EffortLevel {
    const base = declarado ?? (JUDGEMENT_STAGES.includes(stage) ? 'high' : 'medium');
    if (JUDGEMENT_STAGES.includes(stage) && (base === 'low' || base === 'medium')) return 'high';
    return base;
  }

  /**
   * Trava de qualidade: sobe o tier quando a economia comprometeria a correção.
   * Nunca desce — só impede o barato onde ele custa caro.
   */
  private applyQualityLock(
    stage: StageName,
    declarado: CostTier | undefined,
    incompleteLessons?: number,
  ): { tier: CostTier; adjusted?: string } {
    const base = declarado ?? (JUDGEMENT_STAGES.includes(stage) ? 'strong' : 'balanced');

    if (JUDGEMENT_STAGES.includes(stage) && base === 'fast') {
      return {
        tier: 'balanced',
        adjusted: `${stage} é etapa de julgamento — tier 'fast' recusado, usando 'balanced'`,
      };
    }

    if (stage === 'code' && base === 'fast' && (incompleteLessons ?? 0) > 0) {
      return {
        tier: 'balanced',
        adjusted: `${incompleteLessons} lição(ões) sem prevenção — 'code' não desce para 'fast' até a verificação existir`,
      };
    }

    return { tier: base };
  }

  /**
   * Aviso de vocação trocada: modelo de execução numa etapa que decide.
   *
   * Um tier `strong` com modelo barato parece certo na configuração e degrada
   * em silêncio — o caso mais perigoso, porque ninguém percebe até o retrabalho.
   */
  vocationWarnings(allocation: Allocation): string[] {
    const avisos: string[] = [];

    if (JUDGEMENT_STAGES.includes(allocation.stage) && allocation.tier === 'fast') {
      avisos.push(
        `${allocation.stage}: etapa de julgamento com modelo de execução (${allocation.model ?? '-'})`,
      );
    }

    if (allocation.stage === 'code' && allocation.tier === 'strong') {
      avisos.push(`${allocation.stage}: execução com modelo de julgamento — custo sem ganho`);
    }

    return avisos;
  }

  /** O modelo existe no catálogo declarado? (aviso, não bloqueio) */
  isKnownModel(model?: string): boolean {
    if (!model) return true;
    const catalogo = this.config.catalog ?? [];
    if (catalogo.length === 0) return true;
    return catalogo.includes(model);
  }

  /**
   * Especialistas de fan-out da etapa, com modelo PRÓPRIO (ou herda o do primário).
   *
   * Sem `specialists` declarado em `agents.byStage.<etapa>` → devolve vazio (a
   * etapa é serial).
   */
  resolveSpecialists(
    stage: StageName,
    demand?: KiroDemandType,
    primaryModel?: string,
    options: { incompleteLessons?: number } = {},
  ): Allocation[] {
    const doTipo = demand ? this.config.byDemand?.[demand]?.[stage] : undefined;
    const daEtapa = this.config.byStage?.[stage];
    const lista = doTipo?.specialists ?? daEtapa?.specialists ?? [];

    return lista.map((sp) => {
      const aplicado = this.applyQualityLock(stage, sp.tier, options.incompleteLessons);
      return {
        stage,
        agent: sp.agent,
        model: sp.model ?? primaryModel,
        tier: aplicado.tier,
        effort: this.effortFor(stage, sp.effort),
        ...(sp.enableTools === true ? { enableTools: true } : {}),
        source: 'specialist',
        adjusted: aplicado.adjusted,
      };
    });
  }

  /** Tabela de alocação — para o relatório `ai ops alloc`. */
  table(demand?: KiroDemandType, incompleteLessons?: number): Allocation[] {
    const etapas = Object.keys(this.config.byStage ?? {}) as StageName[];
    return etapas.map((stage) => this.allocate(stage, demand, { incompleteLessons }));
  }
}
