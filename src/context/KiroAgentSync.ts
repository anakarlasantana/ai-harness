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
  /** Prompt do agente (markdown), gravado ao lado do JSON e referenciado por `file://`. */
  promptFile?: { path: string; content: string };
}

export interface KiroAgentConfig {
  name: string;
  description: string;
  model: string;
  /** Instrução do agente: `file://./prompts/<nome>.md`, relativo ao JSON. */
  prompt?: string;
  /** Esforco de raciocinio: menos esforco = menos credito (Kiro). */
  effort?: string;
  /** Herda os MCPs globais do Kiro (Azure DevOps, Playwright, Postgres). */
  includeMcpJson?: boolean;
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
  /** Mapa direcional do alvo (`.harness/knowledge/index.json`), se existir. */
  knowledgeFiles?: string[];
  /** Condições conhecidas da base (`.harness/memory/KNOWN-BASELINE.md`), se existir. */
  baselineFiles?: string[];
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


/** Papel e contrato de saída por etapa (genérico, sem dependência de produto). */
const STAGE_BRIEF: Partial<Record<StageName, { papel: string; saida: string }>> = {
  spec: { papel: 'Transforme a demanda em critérios de aceite verificáveis (EARS), cada um com a prova esperada.', saida: 'requirements.md com critérios numerados e a prova de cada um' },
  plan: { papel: 'Divida a spec em tarefas pequenas com wave, fronteira de arquivos e verificação por tarefa.', saida: 'design e tasks com dependências explícitas' },
  code: { papel: 'Implemente só a tarefa recebida, com o menor diff, reutilizando o que já existe. Escreva o teste que falha antes e passa depois.', saida: 'arquivos alterados e saída dos comandos de verificação' },
  qa: { papel: 'Julgue a cobertura dos critérios contra o código e os testes; aponte o que não tem prova.', saida: 'matriz critério → artefato, com `nao_verificado` onde faltar' },
  review: { papel: 'Revise o diff contra a spec, a arquitetura e as lições. Separe defeito de sugestão.', saida: 'achados por severidade com `arquivo:linha`' },
  rework: { papel: 'Ache a causa raiz do defeito e corrija nela, não no sintoma. Proponha o check que impede a repetição.', saida: 'causa raiz, correção, check proposto' },
  debug: { papel: 'Investigue com evidência (logs, reprodução, grafo) e diga a causa provável sem alterar código.', saida: 'hipótese, evidência, próximo passo' },
  sync: { papel: 'Resolva conflitos mecânicos preservando as duas intenções; não altere comportamento.', saida: 'arquivos resolvidos e verificação' },
  simplify: { papel: 'Reduza complexidade sem mudar comportamento; remova duplicação e código morto.', saida: 'diff menor e testes passando' },
  constraints: { papel: 'Transforme padrões e erros recorrentes em regras executáveis (lint, tipo, guard, teste).', saida: 'regra proposta, onde roda, mensagem de erro para o agente' },
  ship: { papel: 'Faça o checklist de go/no-go: verificação verde, critérios provados, sem pendência escondida.', saida: 'go ou no-go com os itens que sustentam' },
  webperf: { papel: 'Audite desempenho web com medições reais, não suposições.', saida: 'métricas antes/depois e recomendações' },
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
      promptFile: { path: `prompts/${name}.md`, content: this.stagePrompt(stage, role) },
      content: {
        name,
        description: this.describeRole(stage, role),
        prompt: `file://./prompts/${name}.md`,
        model: role.model as string,
        effort: role.effort ?? (role.tier === 'fast' ? 'low' : 'high'),
        // Sem herdar o mcp.json o agente nao le o card no Azure DevOps nem
        // tira screenshot pelo Playwright: metade da validacao fica impossivel.
        includeMcpJson: true,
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
      promptFile: { path: `prompts/${name}.md`, content: this.orchestratorPrompt() },
      content: {
        name,
        prompt: `file://./prompts/${name}.md`,
        description:
          'Orquestrador do workspace: escolhe o agente e o modelo de cada etapa e delega. ' +
          'Etapa de julgamento (spec, plan, review, rework, ship) nunca usa modelo barato.',
        model: 'auto',
        includeMcpJson: true,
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
    const recursos = ['core.md', 'graphify.md']
      .map((arquivo) => path.join(raiz, '.kiro', 'steering', arquivo))
      .filter((arquivo) => fs.existsSync(arquivo))
      .map((arquivo) => `file://${arquivo}`);

    for (const extra of this.options.lessonFiles ?? []) {
      if (fs.existsSync(extra)) recursos.push(`file://${extra}`);
    }

    // Mapa direcional: o agente lê o índice antes de abrir arquivo em massa.
    for (const extra of this.options.knowledgeFiles ?? []) {
      if (fs.existsSync(extra)) recursos.push(`file://${extra}`);
    }

    // Condições conhecidas da base: o chat também não deve revalidar o que já
    // é pré-existente (mesmo arquivo que o `ai` CLI injeta no prompt).
    for (const extra of this.options.baselineFiles ?? []) {
      if (fs.existsSync(extra)) recursos.push(`file://${extra}`);
    }

    return recursos;
  }

  /**
   * Playbook do orquestrador, gerado do contrato. Nada aqui é específico de um
   * produto: tabela de etapas e regras vêm de `agents.byStage`.
   */
  private orchestratorPrompt(): string {
    const linhas = Object.entries(this.config.byStage ?? {})
      .filter(([, role]) => role?.model)
      .map(([stage, role]) => {
        const r = role as AgentRoleConfig;
        const tier = r.tier === 'strong' ? 'julgamento' : r.tier === 'fast' ? 'execução' : 'meio';
        return `| ${stage} | \`${this.prefix}${stage}\` | ${r.model} | ${r.effort ?? '-'} | ${tier} |`;
      });

    return [
      '# Orquestrador do harness',
      '',
      'Você coordena o ciclo de desenvolvimento. Confiança vem do ambiente, não de prosa:',
      'prefira o que é verificável por máquina (tipos, lint, testes, runtime) a instruções em texto.',
      '',
      '## Ciclo',
      '',
      'spec → plan → code → verify → qa/review → ship. Delegue cada etapa com `subagent` ao agente da tabela.',
      '',
      '| Etapa | Agente | Modelo | Effort | Natureza |',
      '| :--- | :--- | :--- | :--- | :--- |',
      ...linhas,
      '',
      '## Regras',
      '',
      '1. Tarefa pequena e delimitada: resolva direto, sem delegar. Delegue só quando especialização, isolamento ou verificação independente melhora o resultado.',
      '2. Etapa de julgamento (spec, plan, review, rework, ship) nunca vai para o agente de execução (code, sync, simplify).',
      '3. Aprovação de spec e de plan é humana. Pare, apresente o artefato e peça a decisão. Nunca aprove por conta própria.',
      '4. Antes de ler arquivos: `ai ops knowledge show "<termo>"` (mapa direcional, 0 crédito) e depois `graphify query "<pergunta>"`. Leia as lições (LESSONS.md); lição `incompleta` relacionada à tarefa impede delegar `code` ao modelo barato.',
      '5. "Compila" não prova nada. Cada critério precisa de artefato: saída real de comando, `arquivo:linha`, screenshot (Playwright) para UI. Critério sem artefato fica `nao_verificado`.',
      '6. Quando o usuário corrigir um erro, transforme em check executável (teste, lint, guard, tipo) com `ai ops lessons capture`. Não acrescente aviso em AGENTS.md.',
      '7. Nunca edite AGENTS.md, steering ou `.harness/context.json` para fazer verificação passar. Não faça commit nem push sem pedido explícito.',
      '8. Cada subagente devolve no máximo: resultado, evidência, arquivos alterados, verificação, bloqueios. Repasse só isso adiante.',
      '9. Falhou duas vezes na mesma etapa: pare e reporte a causa raiz em vez de tentar de novo no mesmo modelo.',
      '',
      '## Economia de crédito',
      '',
      '- Menos contexto: grafo antes de arquivo, resultados compactos entre etapas.',
      '- Menos effort onde a verificação sustenta (execução mecânica); effort alto onde se decide.',
      '- `ai ops alloc` mostra a alocação vigente e as travas de qualidade.',
      '',
    ].join('\n');
  }

  /** Instrução curta por etapa: papel e contrato de saída. */
  private stagePrompt(stage: StageName, role: AgentRoleConfig): string {
    const papel = STAGE_BRIEF[stage] ?? { papel: role.why ?? stage, saida: 'resultado, evidência, bloqueios' };
    return [
      `# Etapa ${stage}`,
      '',
      papel.papel,
      '',
      `Saída: ${papel.saida}.`,
      '',
      'Regras: antes de ler arquivos, `ai ops knowledge show \"<termo>\"` (mapa direcional) e depois `graphify query`; siga as lições do contexto; prove com saída real de comando; não edite AGENTS.md, steering nem `.harness/context.json`; não faça commit sem pedido.',
      '',
    ].join('\n');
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
