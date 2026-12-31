import type { AgentsConfig, AgentRoleConfig, CostTier } from './AgentAllocator.js';
import type { StageName } from './stages.js';
import { orientationOneLiner } from './AgentOrientation.js';

/**
 * ClineAgentSync — materializa a alocação do contrato em agentes do Cline.
 *
 * PROBLEMA: o chat do Cline (CLI 3.0.77) não tem `chat.defaultAgent` como o
 * Kiro (`.kiro/settings/cli.json`). Ele abre no modelo do modo (plan/act) e
 * não delega sozinho — um modelo caro atende o pedido inteiro, sem a economia
 * por etapa. No Kiro o `harness-orchestrator` é o agente padrão do chat; no
 * Cline a regra que o chat lê no início da sessão é `.clinerules/*.md`
 * (injetada no system prompt, custo 0 de modelo) e cada agente configurado em
 * `.cline/agents/*.yaml` vira uma tool (`Use the "<name>" subagent: …`) com
 * `providerId`/`modelId` PRÓPRIOS (o subagente usa `je.providerId ?? pai` —
 * o filho sobrescreve o provedor e o modelo do chat).
 *
 * SOLUÇÃO: uma fonte de verdade (`.harness/context.json → agents` +
 * `clineProviderByStage`) e N artefatos gerados:
 *  - `.cline/agents/harness-<etapa>.yaml` (com providerId/modelId);
 *  - `.cline/agents/harness-orchestrator.yaml`;
 *  - o bloco ORQUESTRADOR em `.clinerules/harness-roteamento.md`, com a tabela
 *    etapa → agente(tool) → modelo → provedor e a ordem de delegar ANTES de
 *    responder (para o chat não "ignorar" o orquestrador).
 *
 * Nada aqui conhece produto: a tabela sai de `agents.byStage`; o provedor,
 * de `clineProviderByStage` (string livre do Cline) ou herda do chat.
 */

/** Esquema do frontmatter que o Cline CLI lê (`wae` no binário 3.0.77). */
export interface ClineAgentFrontmatter {
  name: string;
  description: string;
  tools?: string[];
  skills?: string[];
  providerId?: string;
  modelId?: string;
  maxIterations?: number;
}

export interface ClineAgentFile {
  /** Nome do agente/tool no Cline (prefixo `harness-`). */
  name: string;
  /** Etapa do pipeline que ele atende. */
  stage: StageName | 'orchestrator';
  /** Conteúdo do `.cline/agents/<name>.yaml` (frontmatter + corpo markdown). */
  content: string;
  /** Caminho relativo ao workspace (`.cline/agents/<name>.yaml`). */
  path: string;
}

export interface ClineSyncOptions {
  /** Raiz do workspace alvo. */
  workspaceRoot: string;
  /** Prefixo dos nomes (default `harness-`). */
  prefix?: string;
  /**
   * Modelo por etapa específico do CLINE (`clineModelByStage` do contrato).
   * Vence o `agents.byStage[etapa].model` no `modelId` do YAML — permite Claude
   * nas etapas de julgamento no Cline com o harness interno ainda em deepseek.
   */
  models?: Record<string, string>;
}

const TOOLS_BY_STAGE: Partial<Record<StageName, string[]>> = {
  spec: ['readFile', 'editor', 'bash'],
  plan: ['readFile', 'editor', 'bash'],
  code: ['readFile', 'editor', 'applyPatch', 'bash'],
  // PHASE-01A U9 (H10, D12-chat) — PARIDADE com o Kiro: as etapas de revisão/
  // leitura (não testam) perdem o `bash` (o "shell" do Cline). Leitura por arquivo.
  qa: ['readFile'],
  review: ['readFile'],
  rework: ['readFile', 'editor', 'applyPatch', 'bash'],
  debug: ['readFile'],
  sync: ['readFile', 'editor', 'applyPatch', 'bash'],
  simplify: ['readFile', 'editor', 'applyPatch', 'bash'],
  constraints: ['readFile'],
  ship: ['readFile', 'bash'],
  webperf: ['readFile'],
  audit: ['readFile'],
};

/** Papel e contrato de saída por etapa (o mesmo do Kiro, sem produtor). */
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
  audit: { papel: 'Julga a cobertura dos critérios contra o código e os testes; não corrige código, aponta o que não tem prova.', saida: 'achados por severidade com arquivo:linha' },
};

/** Escapa um valor YAML simples (sem quebras, sem aspas quebra). */
function yamlValue(valor: string): string {
  return /^[A-Za-z0-9_./:-]+$/.test(valor) ? valor : JSON.stringify(valor);
}

/** Monta o YAML do agente: frontmatter do Cline + corpo (system prompt). */
export function renderClineAgentYaml(front: ClineAgentFrontmatter, body: string): string {
  const linhas: string[] = ['---', `name: ${yamlValue(front.name)}`, `description: ${yamlValue(front.description)}`];
  if (front.tools && front.tools.length > 0) linhas.push(`tools: [${front.tools.join(', ')}]`);
  if (front.skills && front.skills.length > 0) linhas.push(`skills: [${front.skills.join(', ')}]`);
  if (front.providerId) linhas.push(`providerId: ${yamlValue(front.providerId)}`);
  if (front.modelId) linhas.push(`modelId: ${yamlValue(front.modelId)}`);
  if (front.maxIterations) linhas.push(`maxIterations: ${front.maxIterations}`);
  linhas.push('---', '', body.trimEnd(), '');
  return linhas.join('\n');
}

export class ClineAgentSync {
  private readonly prefix: string;

  constructor(
    private readonly config: AgentsConfig,
    private readonly providers: Record<string, string> = {},
    private readonly options: ClineSyncOptions = { workspaceRoot: '.' },
  ) {
    this.prefix = options.prefix ?? 'harness-';
  }

  /** Um agente por etapa declarada, mais o orquestrador. */
  plan(): ClineAgentFile[] {
    const byStage = this.config.byStage ?? {};
    const arquivos: ClineAgentFile[] = [];
    for (const [stage, role] of Object.entries(byStage) as [StageName, AgentRoleConfig][]) {
      if (!role?.model) continue;
      arquivos.push(this.buildStageAgent(stage, role));
    }
    arquivos.push(this.buildOrchestrator());
    return arquivos;
  }

  private providerOf(stage: StageName): string | undefined {
    const p = this.providers[stage];
    return p && p.trim() ? p.trim() : undefined;
  }

  /**
   * Modelo do agente no Cline: `clineModelByStage[etapa]` (do contrato) vence o
   * `agents.byStage[etapa].model`. Orquestrador: `clineModelByStage.orchestrator`
   * → `agents.orchestrator.model` → `clineModelByStage.plan` → `byStage.plan.model`.
   */
  private modelOf(stage: StageName | 'orchestrator'): string | undefined {
    const mapa = this.options.models ?? {};
    const doMapa = mapa[stage]?.trim();
    if (doMapa) return doMapa;
    if (stage === 'orchestrator') {
      return (
        (this.config.orchestrator?.model as string | undefined) ??
        mapa.plan?.trim() ??
        (this.config.byStage?.plan?.model as string | undefined)
      );
    }
    return this.config.byStage?.[stage]?.model as string | undefined;
  }

  /** Um agente por etapa, com o provedor e o modelo declarados no contrato. */
  private buildStageAgent(stage: StageName, role: AgentRoleConfig): ClineAgentFile {
    const name = `${this.prefix}${stage}`;
    const providerId = this.providerOf(stage);
    const front: ClineAgentFrontmatter = {
      name,
      description: this.describeRole(stage, role),
      tools: TOOLS_BY_STAGE[stage] ?? ['readFile'],
      ...(providerId ? { providerId } : {}),
      modelId: this.modelOf(stage) as string,
    };
    return {
      name,
      stage,
      path: `.cline/agents/${name}.yaml`,
      content: renderClineAgentYaml(front, this.stagePrompt(stage, role)),
    };
  }

  private buildOrchestrator(): ClineAgentFile {
    const name = `${this.prefix}orchestrator`;
    const orqProvider = this.providers['orchestrator'] ?? this.providers['plan'];
    const orqModel = this.modelOf('orchestrator');
    const front: ClineAgentFrontmatter = {
      name,
      description:
        'Orquestrador do harness: delega cada etapa ao agente (tool) da tabela. ' +
        'Etapa de julgamento (spec, plan, review, rework, ship) nunca usa modelo barato.',
      tools: ['readFile', 'editor', 'bash'],
      ...(orqProvider ? { providerId: orqProvider } : {}),
      ...(orqModel ? { modelId: orqModel } : {}),
    };
    return {
      name,
      stage: 'orchestrator',
      path: `.cline/agents/${name}.yaml`,
      content: renderClineAgentYaml(front, this.orchestratorPrompt()),
    };
  }

  private describeRole(stage: StageName, role: AgentRoleConfig): string {
    const tier: Record<CostTier, string> = {
      strong: 'julgamento — não economizar',
      balanced: 'meio de caminho',
      fast: 'execução mecânica',
    };
    return `Etapa ${stage} (${tier[role.tier ?? 'balanced']}): ${role.why ?? role.agent ?? ''}`.trim();
  }

  /** Instrução curta da etapa (papel + saída + regras). */
  private stagePrompt(stage: StageName, role: AgentRoleConfig): string {
    const papel = STAGE_BRIEF[stage] ?? { papel: role.why ?? stage, saida: 'resultado, evidência, bloqueios' };
    return [
      `# Etapa ${stage}`,
      '',
      papel.papel,
      '',
      `Saída: ${papel.saida}.`,
      '',
      orientationOneLiner(),
      '',
    ].join('\n');
  }

  /** Tabela etapa → agente → modelo → provedor (derivada do contrato, não escrita à mão). */
  private tableRows(): string[] {
    return Object.entries(this.config.byStage ?? {})
      .filter(([, role]) => role?.model)
      .map(([stage, role]) => {
        const r = role as AgentRoleConfig;
        const tier = r.tier === 'strong' ? 'julgamento' : r.tier === 'fast' ? 'execução' : 'meio';
        const provider = this.providers[stage] ?? '(herda do chat)';
        // O modelo da tabela tem de ser o MESMO do YAML (clineModelByStage vence).
        const model = this.modelOf(stage as StageName) ?? r.model;
        return `| ${stage} | \`${this.prefix}${stage}\` | ${model} | ${provider} | ${r.effort ?? '-'} | ${tier} |`;
      });
  }

  /**
   * Playbook do orquestrador, gerado do contrato (o mesmo do Kiro, reescrito
   * para a tool do Cline: `spawn_agent` → tool `harness-<etapa>`).
   */
  orchestratorPrompt(): string {
    return [
      '# Orquestrador do harness',
      '',
      'Você coordena o ciclo de desenvolvimento. Confiança vem do ambiente, não de prosa:',
      'prefira o que é verificável por máquina (tipos, lint, testes, runtime) a instruções em texto.',
      '',
      '## Ciclo',
      '',
      'spec → plan → code → verify → qa/review → ship. **Antes de responder, delegue** cada etapa à tool (agente) da tabela — nunca responda direto com o modelo do chat.',
      '',
      '| Etapa | Agente (tool) | Modelo | Provedor | Effort | Natureza |',
      '| :--- | :--- | :--- | :--- | :--- | :--- |',
      ...this.tableRows(),
      '',
      '## Regras',
      '',
      '0. **Pedido novo (demanda)**: comece pelo planejamento — `ai ops demand briefing <card>` → `ai spec new <ID> "<título>" --card <card>` → `ai spec draft <ID>` (fan-out paralelo dos especialistas, **no mesmo turno**) → `ai spec review <ID>` → **pare** e peça a aprovação; só depois `ai spec approve` → `ai plan draft <ID>`.',
      '1. Toda demanda vinculada tem `code` e `review` DELEGADOS à tool da etapa: o chat planeja, distribui e consolida — não faz o código sozinho. Só pergunta, leitura e ajuste sem spec pode ser resolvido direto.',
      '2. Etapa de julgamento (spec, plan, review, rework, ship) nunca vai para a tool de execução (code, sync, simplify).',
      '3. Aprovação de spec e de plan é humana. Pare, apresente o artefato e peça a decisão. Nunca aprove por conta própria.',
      '4. ' + orientationOneLiner() + ' Leia as lições (LESSONS.md); lição `incompleta` relacionada à tarefa impede delegar `code` ao modelo barato.',
      '5. "Compila" não prova nada. Cada critério precisa de artefato: saída real de comando, `arquivo:linha`, screenshot (Playwright) para UI. Critério sem artefato fica `nao_verificado`.',
      '6. Quando o usuário corrigir um erro, transforme em check executável (teste, lint, guard, tipo) com `ai ops lessons capture`. Não acrescente aviso em AGENTS.md.',
      '7. Nunca edite AGENTS.md, steering ou `.harness/context.json` para fazer verificação passar. Não faça commit nem push sem pedido explícito.',
      '8. Cada subagente devolve no máximo: resultado, evidência, arquivos alterados, verificação, bloqueios. Repasse só isso adiante.',
      '9. Falhou duas vezes na mesma etapa: pare e reporte a causa raiz em vez de tentar de novo no mesmo modelo.',
      '',
      '## Fan-out (paralelo)',
      '',
      '- Quando a etapa tem fan-out (`ai ops alloc` mostra `N esp. (paralelo)`), rode os especialistas **no mesmo turno** (paralelo).',
      '- A auditoria usa `ai verify audit <ID> --agentes` (fan-out de `code-reviewer`, `security-auditor`, `architecture-reviewer` e `test-engineer`, cada um no seu modelo).',
      '- O merge é seu: agregue os relatórios e cite `arquivo:linha` no laudo.',
      '',
      '## Economia de crédito',
      '',
      '- Menos contexto: grafo antes de arquivo, resultados compactos entre etapas.',
      '- Menos effort onde a verificação sustenta (execução mecânica); effort alto onde se decide.',
      '- `ai ops alloc` mostra a alocação vigente e as travas de qualidade.',
      '',
    ].join('\n');
  }
}

/** Marcadores do bloco do orquestrador em `.clinerules/harness-roteamento.md`. */
export const ORCHESTRATOR_START = '<!-- harness:orchestrator:start -->';
export const ORCHESTRATOR_END = '<!-- harness:orchestrator:end -->';

/**
 * Bloco que o chat lê no início da sessão (`.clinerules` é injetado no system
 * prompt, custo 0): manda delegar à tool da etapa ANTES de responder.
 * Derivado do mesmo contrato do `orchestratorPrompt()`.
 */
export function renderOrchestratorBlock(sync: ClineAgentSync): string {
  return [ORCHESTRATOR_START, sync.orchestratorPrompt().trimEnd(), ORCHESTRATOR_END].join('\n');
}

/** Mescla (ou substitui) o bloco do orquestrador entre os marcadores. */
export function mergeOrchestratorBlock(existing: string | null, block: string): string {
  const texto = existing ?? '';
  const i = texto.indexOf(ORCHESTRATOR_START);
  const j = texto.indexOf(ORCHESTRATOR_END);
  if (i >= 0 && j > i) {
    return `${texto.slice(0, i)}${block}${texto.slice(j + ORCHESTRATOR_END.length)}`.trimEnd() + '\n';
  }
  return `${texto.trimEnd()}${texto.trim() ? '\n\n' : ''}${block}\n`;
}

/** Valida os agentes gerados contra o contrato. */
export function validateClineAgents(files: ClineAgentFile[], providers: Record<string, string> = {}): string[] {
  const problemas: string[] = [];
  const orq = files.find((f) => f.name.endsWith('orchestrator'));
  if (!orq) problemas.push('harness-orchestrator ausente');
  for (const f of files) {
    if (!/\nmodelId: \S/.test(f.content)) problemas.push(`${f.name}: modelId vazio`);
    if (f.stage !== 'orchestrator' && !/\nproviderId: \S/.test(f.content)) {
      const p = providers[f.stage];
      if (p) problemas.push(`${f.name}: providerId ausente (providerByStage.${f.stage}=${p})`);
    }
  }
  for (const f of files) {
    if (!f.content.includes('\n---\n')) problemas.push(`${f.name}: sem frontmatter`);
  }
  return problemas;
}
