import fs from 'node:fs';
import path from 'node:path';
import type { AgentsConfig, AgentRoleConfig, CostTier } from './AgentAllocator.js';
import type { StageName } from './stages.js';

/**
 * KiroAgentSync — materializa a alocação do contrato em agentes do Kiro.
 *
 * PROBLEMA: o contrato declara "na etapa code use qwen3-coder-next". O Kiro só
 * obedece isso se existir um AGENTE com esse modelo no seu `model` field e se o
 * orquestrador puder delegar para ele.
 *
 * SOLUÇÃO: uma fonte de verdade (`.harness/context.json → agents`) e N artefatos
 * gerados. Mudar o modelo de uma etapa = rodar `ai kiro sync-agents`.
 *
 * Por que agentes GLOBAIS (`~/.kiro/agents/`) e não de projeto: o repositório da
 * empresa não versiona configuração de harness. O global vale em qualquer
 * workspace e pode apontar `resources` para os arquivos do alvo.
 *
 * Referência: Kiro Docs — Custom agents (`model` por agente) e Sub-agents
 * (`tools` precisa incluir `subagent`; cada subagente roda no SEU modelo).
 */

export interface KiroAgentFile {
  /** Nome do agente no Kiro (prefixo separa do que o projeto já tem). */
  name: string;
  /** Etapa(s) do pipeline que ele atende. */
  stage: StageName;
  /** Conteúdo JSON pronto para `~/.kiro/agents/<name>.json`. */
  content: KiroAgentConfig;
  /** Caminho relativo onde gravar. */
  path: string;
}

export interface KiroAgentConfig {
  name: string;
  description: string;
  model: string;
  /** Esforco de raciocinio: menos esforco = menos credito (Kiro). */
  effort?: string;
  tools: string[];
  resources: string[];
  permissions?: { rules: { capability: string; match: string[]; effect: string }[] };
  toolsSettings?: Record<string, unknown>;
  welcomeMessage?: string;
}

export interface SyncOptions {
  /** Raiz do workspace alvo (IN). */
  workspaceRoot: string;
  /** Arquivos de contexto do harness a injetar como resource. */
  lessonFiles?: string[];
  /** Prefixo dos nomes, para não colidir com agentes existentes. */
  prefix?: string;
}

/**
 * Perfil de ferramentas por etapa. Um planejador não precisa escrever arquivo;
 * um implementador não precisa delegar. Menos ferramenta = menos prompt e menos
 * chance de o modelo fazer a coisa errada.
 */
const TOOLS_BY_STAGE: Partial<Record<StageName, string[]>> = {
  spec: ['read', 'write', 'shell'],
  plan: ['read', 'write', 'shell'],
  code: ['read', 'write', 'shell'],
  qa: ['read', 'shell'],
  review: ['read', 'shell'],
  rework: ['read', 'write', 'shell'],
  debug: ['read', 'shell'],
  sync: ['read', 'write', 'shell'],
  simplify: ['read', 'write', 'shell'],
  constraints: ['read'],
  ship: ['read', 'shell'],
  webperf: ['read', 'shell'],
};

export class KiroAgentSync {
  private readonly prefix: string;

  constructor(
    private readonly config: AgentsConfig,
    private readonly options: SyncOptions,
  ) {
    this.prefix = options.prefix ?? 'harness-';
  }

  /** Gera um agente por etapa declarada, mais o orquestrador. */
  plan(): KiroAgentFile[] {
    const byStage = this.config.byStage ?? {};
    const arquivos: KiroAgentFile[] = [];

    for (const [stage, role] of Object.entries(byStage) as [StageName, AgentRoleConfig][]) {
      if (!role?.model) continue;
      arquivos.push(this.buildStageAgent(stage, role));
    }

    arquivos.push(this.buildOrchestrator(arquivos.map((a) => a.name)));
    return arquivos;
  }

  /** Um agente por etapa, com o modelo e as ferramentas do papel. */
  private buildStageAgent(stage: StageName, role: AgentRoleConfig): KiroAgentFile {
    const name = `${this.prefix}${stage}`;

    return {
      name,
      stage,
      path: `${name}.json`,
      content: {
        name,
        description: this.describeRole(stage, role),
        model: role.model as string,
        effort: role.effort ?? (role.tier === 'fast' ? 'low' : 'high'),
        tools: TOOLS_BY_STAGE[stage] ?? ['read'],
        resources: this.resourcesFor(),
        welcomeMessage: `Agente ${stage} (${role.model}). ${role.why ?? ''}`.trim(),
      },
    };
  }

  /**
   * Orquestrador que delega. Sem `subagent` no array `tools` ele não delega —
   * é exatamente o defeito encontrado nos agentes de projeto do IN.
   */
  private buildOrchestrator(subagents: string[]): KiroAgentFile {
    const name = `${this.prefix}orchestrator`;

    return {
      name,
      stage: 'plan',
      path: `${name}.json`,
      content: {
        name,
        description:
          'Orquestrador do workspace: escolhe o agente e o modelo de cada etapa e delega. ' +
          'Etapa de julgamento (spec, plan, review, rework, ship) nunca usa modelo barato.',
        model: 'auto',
        tools: ['read', 'write', 'shell', 'subagent'],
        resources: this.resourcesFor(),
        permissions: {
          rules: [{ capability: 'subagent', match: ['*'], effect: 'allow' }],
        },
        toolsSettings: {
          // Os agentes ficam na RAIZ de ~/.kiro/agents, então o nome é o próprio id.
          // Prefixar de novo geraria harness/harness-code e o Kiro não acharia.
          subagent: { availableAgents: subagents, trustedAgents: [] },
        },
        welcomeMessage:
          'Orquestrador pronto. Vou delegar cada etapa ao agente com o modelo adequado.',
      },
    };
  }

  /** Resources comuns: steering do alvo + lições acumuladas. */
  private resourcesFor(): string[] {
    const raiz = this.options.workspaceRoot;
    const recursos = [
      `file://${path.join(raiz, '.kiro', 'steering', 'core.md')}`,
      `file://${path.join(raiz, '.kiro', 'steering', 'graphify.md')}`,
    ];

    for (const extra of this.options.lessonFiles ?? []) {
      if (fs.existsSync(extra)) recursos.push(`file://${extra}`);
    }

    return recursos;
  }

  private describeRole(stage: StageName, role: AgentRoleConfig): string {
    const tier: Record<CostTier, string> = {
      strong: 'julgamento — nunca economizar',
      balanced: 'meio de caminho',
      fast: 'execução mecânica',
    };
    return `Etapa ${stage} (${tier[role.tier ?? 'balanced']}): ${role.why ?? role.agent ?? ''}`.trim();
  }
}

/** Valida os agentes gerados contra o contrato declarado. */
export function validateKiroAgents(
  files: KiroAgentFile[],
  catalog: string[] = [],
): string[] {
  const problemas: string[] = [];

  for (const f of files) {
    //  é roteamento do próprio Kiro, não um modelo de catálogo.
    const ehAuto = f.content.model === 'auto';

    if (!ehAuto && catalog.length > 0 && !catalog.includes(f.content.model)) {
      problemas.push(`${f.name}: modelo "${f.content.model}" não está no catálogo declarado`);
    }

    if (f.content.tools.length === 0) {
      problemas.push(`${f.name}: nenhuma ferramenta declarada`);
    }
  }

  const orquestrador = files.find((f) => f.name.endsWith('orchestrator'));
  if (orquestrador && !orquestrador.content.tools.includes('subagent')) {
    problemas.push(`${orquestrador.name}: sem "subagent" em tools — não consegue delegar`);
  }

  return problemas;
}
