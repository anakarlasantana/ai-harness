import fs from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import type { AppEnv, ProviderKind } from '../config/env.js';
import { ContextAssembler } from '../context/ContextAssembler.js';
import { creditFor } from '../core/CostReport.js';
import { LocalContextLoader, localProvider } from '../context/LocalContextLoader.js';
import {
  resolveStageModel,
  resolveStageModelFallbacks,
  resolveStageEffort,
  allocatedForStage,
  resolveStageMcpTools,
  resolveStageProvider,
  resolveStageTuning,
  resolveStageSpecialists,
} from '../context/resolution.js';
import { REPO_MAP_TOOL, RepoIndex, filterMapByArea } from '../context/RepoIndex.js';
import { ToolRegistry } from '../tools/ToolRegistry.js';
import { ToolDiscovery } from '../tools/ToolDiscovery.js';
import { KnowledgeRouter, type KnowledgeConfig } from '../context/KnowledgeRouter.js';
import { GraphQuery, type GraphifyConfig } from '../context/GraphQuery.js';
import { GraphContext } from '../context/GraphContext.js';
import { LessonRetriever } from '../memory/LessonRetriever.js';
import { LessonStore } from '../memory/LessonStore.js';
import { KnownBaselineStore } from '../memory/KnownBaseline.js';
import { STAGE_CONFIG, type StageName } from '../context/stages.js';
import { routePersona, renderRouting, type RoutingRule } from '../context/AgentRouter.js';
import { buildFanOutPlan, renderFanOutLine } from '../context/FanOutPlan.js';
import { log } from '../core/logger.js';
import { EventBus, defaultEventLogPath, nextStageTransition, rememberStage, stageTransitionEvent } from '../core/AgentEvent.js';
import { appendStageWindow } from '../audit/AuditFanOut.js';
import { appendAudit } from '../security/AuditLog.js';
import type { ExecutionRecord } from '../core/ExecutionRecord.js';
import { createExecutionRecord } from '../core/ExecutionRecord.js';
import { detectStack } from '../engine/StackDetector.js';
import { Orchestrator, extractFilesFromText } from '../engine/Orchestrator.js';
import { QALoop } from '../engine/QALoop.js';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { McpRegistry } from '../mcp/McpRegistry.js';
import { McpManager } from '../mcp/McpManager.js';
import { createProvider } from '../providers/ProviderFactory.js';
import {
  buildDoctorReport,
  formatDoctorReport,
  probeModels,
  reportModelsProbe,
} from '../providers/diagnostics.js';
import type { LLMProvider } from '../providers/LLMProvider.js';
import { startDashboard } from './dashboard-server.js';
import { ensureOfficeService } from '../monitor/OfficeService.js';
import { registerLessonsCommands } from './lessons-commands.js';
import { registerBaselineCommands } from './baseline-commands.js';
import { registerMemoryCommands } from './memory-commands.js';
import { registerKnowledgeCommands } from './knowledge-commands.js';
import { registerUmbrellaCommands } from './umbrella-commands.js';
import { registerRunCommands } from './run-commands.js';
import { registerHookCommands } from './hook-commands.js';
import { registerApprovalCommands } from './approval-commands.js';
import { registerChatSandboxCommands } from './chat-sandbox-commands.js';
import { registerOfficeCommands } from './office-commands.js';
import { registerFixCommand } from './fix-commands.js';
import { registerProofsCommand } from './verify-proofs-commands.js';
import { registerApiCommand, registerDocsCommand, registerE2ECommand, runE2ECommand } from './verify-commands.js';
import { registerAuditCommand } from './audit-commands.js';
import { registerPlanCommand } from './plan-commands.js';
import { checkCodeGates } from '../spec/CodeGateCheck.js';
import { applyAutoApproval } from '../spec/HumanApproval.js';
import { autoAllowed } from '../spec/Autonomy.js';
import { findSpec, readDemandSpec, readSpecDocument } from '../spec/SpecDocument.js';
import { buildChangePacket, repoDirOf } from '../context/ChangePacket.js';
import { resolveDemandRepo } from '../audit/RepoResolver.js';
import { registerSpecCommand } from './spec-commands.js';
import { runFastCheck, renderFastCheck, type FastCheckPolicy } from '../verify/FastCheck.js';
import { resolveAuditContract } from '../audit/AuditContract.js';
import { orientationFor } from '../context/AgentOrientation.js';

export interface CommonFlags {
  provider?: ProviderKind;
  templates?: string;
  dryRun?: boolean;
  json?: boolean;
  maxIterations?: string;
  mcpFromKiro?: boolean;
  model?: string;
  sequential?: boolean;
  /** AUD-008: aprovação automática pelo gate de máquina (exige autonomy.enabled no alvo). */
  auto?: boolean;
  /** AUD-009: tipo de demanda (Ticket/Incident/User Story/Improvement) para `agents.byDemand`. */
  demand?: string;
  /** Etapa de julgamento: spec cujos critérios entram no pacote de evidência. */
  spec?: string;
  /** Etapa de julgamento: repositório (de `repos`) cujo diff entra no pacote. */
  repo?: string;
  /** Etapa de julgamento: arquivos com saída de verificação já executada. */
  evidence?: string[];
  /**
   * Quem executa a etapa que ESCREVE código: `stage` (plano interno, default) ou
   * `cline` (delega ao Cline CLI — o chat que tem ferramenta de arquivo).
   * Só vale para `code` e `simplify`: `review`/`ship` são julgamento e ficam no
   * provider do harness (real, sem ferramenta).
   */
  runner?: string;
}

/**
 * U2 (PHASE-00): ponto de injeção POR CÓDIGO — nenhuma flag, variável de
 * ambiente nem campo de contrato escolhe o dublê. Só quem importa este módulo
 * (os checks) passa `deps`. Na CLI, `deps` é sempre `{}` e nada muda.
 */
export interface SessionDeps {
  /** Substitui a criação do provedor (ex.: `FakeProvider` nos checks). */
  providerFactory?: (env: AppEnv, stage: StageName) => LLMProvider;
  /** Substitui a criação do `McpManager` (sem a tool nativa `repo_map`). */
  mcpManagerFactory?: (registry: McpRegistry) => McpManager;
  /** Relógio injetado para determinismo (custos/janelas). Padrão: `new Date()`. */
  now?: () => Date;
}

interface Session {
  env: AppEnv;
  local: ReturnType<typeof LocalContextLoader.load>;
  memory: ExecutionMemory;
  assembler: ContextAssembler;
  provider: LLMProvider;
  registry: McpRegistry;
  deps: SessionDeps;
}

function buildSession(env: AppEnv, flags: CommonFlags, stage: StageName, deps: SessionDeps = {}): Session {
  const local = LocalContextLoader.load(env.cwd);
  const fromContext = localProvider(local);
  // One provider per app; the model varies per stage. `auto` in context.json
  // means "infer the wire format from the configured endpoint". Só a fábrica
  // injetada (código) substitui isto; nunca flag/env/contrato.
  const provider = deps.providerFactory
    ? deps.providerFactory(env, stage)
    : createProvider(env, {
        override: flags.provider,
        fromLocalContext:
          fromContext && fromContext !== 'auto'
            ? fromContext
            : resolveStageProvider(stage, local.config, env),
      });
  const assembler = new ContextAssembler({ templatesPath: flags.templates, local });
  const memory = new ExecutionMemory(env.cwd);
  const registry = McpRegistry.load({
    cwd: env.cwd,
    fromKiro: flags.mcpFromKiro,
    localServers: local.config.mcpServers,
  });
  return { env, local, memory, assembler, provider, registry, deps };
}


/**
 * Cria o McpManager do app e registra as tools nativas do harness.
 * `repo_map` entra no catalogo de TODOS os stages (custo zero quando nao
 * chamada) e responde "onde olhar" antes de o modelo ler arquivos.
 */
function createMcpManager(session: Session): McpManager {
  const mcp = session.deps.mcpManagerFactory
    ? session.deps.mcpManagerFactory(session.registry)
    : new McpManager(session.registry);
  mcp.registerNativeTool(REPO_MAP_TOOL, async (args) => {
    const map = RepoIndex.readOrRefresh(session.env.cwd);
    const area = typeof args.area === 'string' ? args.area : undefined;
    return area ? filterMapByArea(map, area) : map;
  });
  // PHASE-02 U8: descoberta mínima — `tools.search` só devolve ferramentas
  // que a concessão permite (T-01: com concessão de leitura, nenhuma escrita).
  mcp.registerNativeTool(TOOLS_SEARCH_TOOL, async (args) => {
    const query = typeof args.query === 'string' ? args.query : '';
    const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : 8;
    const reg = new ToolRegistry();
    for (const t of mcp.getTools()) {
      reg.register({
        id: `${t.server}.${t.name}`,
        source: t.server === 'harness' ? 'native' : 'mcp',
        description: t.description,
        schema: t.inputSchema,
        origin: { server: t.server },
      });
    }
    // Concessão de leitura para a busca (a etapa declara a whitelist; aqui
    // filtramos apenas por leitura para o resultado nunca sugerir escrita).
    const grant = { allow: ['*'], effects: ['read'] as const, scopesRequired: {} };
    return new ToolDiscovery(reg).search(query, grant as unknown as import('../tools/types.js').ToolGrant, limit);
  });
  return mcp;
}

/** PHASE-02 U8: ferramenta nativa de descoberta (BM25 local). */
const TOOLS_SEARCH_TOOL = {
  server: 'harness',
  name: 'tools_search',
  description:
    'Busca ferramentas por descrição (BM25 local). Só devolve ferramentas que a ' +
    'concessão de leitura permite — nunca sugere uma escrita.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Texto da busca (ex.: comentário card)' },
      limit: { type: 'number', description: 'Máximo de resultados (default 8)' },
    },
    required: ['query'],
  },
} as unknown as import('../providers/LLMProvider.js').ToolDefinition;

/**
 * Pacote de evidência de uma etapa de julgamento (0 crédito): critérios da spec
 * e diff do repositório da demanda, resolvido como na auditoria (flag →
 * tasks filhas → texto da spec). Sem repo resolvido, falha alto: julgar sem
 * diff é exatamente o defeito que o pacote corrige.
 */
function judgmentPacket(cwd: string, flags: CommonFlags): string {
  const local = LocalContextLoader.load(cwd);
  const cfg = local.config as {
    repos?: Record<string, unknown>;
    demands?: { ado?: { defaultRepoByPrefix?: Record<string, string | null> } };
  };
  const spec = flags.spec ? findSpec(cwd, flags.spec) : undefined;
  const demanda = spec ? readDemandSpec(spec.dir) : undefined;
  const decisao = resolveDemandRepo({
    root: cwd,
    ...(flags.repo ? { flag: flags.repo } : {}),
    defaultRepoByPrefix: cfg.demands?.ado?.defaultRepoByPrefix ?? {},
    declaredRepos: Object.keys(cfg.repos ?? {}),
    childRoles: demanda?.header.childCards.map((c) => c.role) ?? [],
    specDir: spec?.dir ?? null,
  });
  const repo = decisao.repo ?? undefined;
  const dir = repo ? repoDirOf(cwd, cfg.repos ?? {}, repo) : undefined;
  if (!repo || !dir) {
    throw new Error(
      `não sei qual repositório julgar${flags.spec ? ` para a spec ${flags.spec}` : ''}: passe --repo <nome> (um de: ${Object.keys(cfg.repos ?? {}).join(', ') || 'nenhum declarado em repos'})`,
    );
  }
  const pacote = buildChangePacket({
    repoDir: dir,
    repoName: repo,
    ...(spec ? { specId: String(spec.front.id ?? flags.spec), criterios: spec.criterios, specDir: spec.dir } : {}),
    ...(flags.evidence?.length ? { evidence: flags.evidence.map((f) => path.resolve(cwd, f)) } : {}),
  });
  log.info(`pacote de evidência: ${repo} (${decisao.source}) · ${pacote.files.length} arquivo(s)${pacote.truncated ? ' · cortado' : ''}${spec ? ` · ${spec.criterios.length} critério(s)` : ''}`);
  return pacote.text;
}

function withStackHint(env: AppEnv, text: string): string {
  const local = LocalContextLoader.load(env.cwd);
  const stack = detectStack(env.cwd, local.config);
  return `[STACK DETECTADA] ${stack.hint}\n[RAIZ] ${env.cwd}\n\n${text}`;
}

function stagePersona(stage: StageName): string {
  const map: Record<StageName, string> = {
    plan: 'project-manager',
    code: 'developer',
    qa: 'test-engineer',
    e2e: 'test-runner',
    rework: 'techlead',
    sync: 'sync',
    spec: 'project-manager',
    review: 'code-reviewer',
    ship: 'developer',
    simplify: 'developer',
    constraints: 'techlead',
    webperf: 'web-performance-auditor',
    debug: 'developer',
    design: 'ui-ux-designer',
    'design-review': 'design-reviewer',
    'design-code': 'design-to-code',
    audit: 'audit',
  };
  return map[stage];
}

function stageUsesTools(_stage: StageName): boolean {
  // TODO os stages usam ferramentas, incluindo `plan`.
  // Antes, `plan` era text-only e — instruido a "analisar a aplicacao" — o modelo
  // inventava chamadas em texto puro (DSML do DeepSeek v4) e devolvia
  // `toolCalls: 0`. O custo de leitura e controlado pela whitelist `mcpTools`
  // do .harness/context.json (ex.: plan so pode repo_map/list/read/status).
  return true;
}

function statusForStage(stage: StageName, hitCap: boolean): ExecutionRecord['status'] {
  if (hitCap) return 'error';
  switch (stage) {
    case 'plan':
      return 'planned';
    case 'code':
      return 'coded';
    case 'qa':
      return 'qa-passed';
    case 'rework':
      return 'reworked';
    case 'sync':
      return 'synced';
    default:
      // Intermediate workflow stages (spec, review, ship, design, ...) leave
      // the task status unchanged at the persisted level; we record them in
      // the execution trace only.
      return 'coded';
  }
}

interface RunStageArgs {
  env: AppEnv;
  flags: CommonFlags;
  stage: StageName;
  taskId: string;
  userText: string;
  ensureTask: () => Promise<ExecutionRecord>;
  /**
   * OFF-003: contexto comum da demanda (briefing do card/mapa/lições/baseline)
   * injetado no system prompt do primário E dos especialistas do fan-out.
   */
  contextExtra?: string;
  /** OFF-003: chamado com o texto final (antes do output) — ex.: gravar `## Abordagem`. */
  onResult?: (text: string) => void;
  /** U2 (PHASE-00): injeção por código para os checks. Ausente na CLI → `{}`. */
  deps?: SessionDeps;
}

/**
 * Monta o "pacote de contexto barato" de uma etapa: mapa direcional
 * (knowledge), subgrafo focado (graphify explain/affected), lições e o
 * recorte do repo-map. Cada bloco tem teto; ausência de qualquer um devolve
 * string vazia e a etapa segue — nunca quebra por causa de contexto.
 */
async function cheapContextFor(
  session: Session,
  stage: StageName,
  task: ExecutionRecord,
  userText: string,
): Promise<{ knowledge?: string; graph?: string; lessons?: string; baseline?: string; map?: string }> {
  const cwd = session.env.cwd;
  const cfg = session.local.config as {
    knowledge?: KnowledgeConfig;
    graphify?: GraphifyConfig;
    lessons?: { dir?: string; index?: string; maxPerPrompt?: number; maxTokens?: number };
    baseline?: { dir?: string; index?: string; maxTokens?: number };
  };
  const arquivos = task.filesChanged ?? [];
  const objetivo = `${task.description ?? ''} ${userText}`.trim();

  let knowledge: string | undefined;
  if (cfg.knowledge?.enabled !== false) {
    const bloco = new KnowledgeRouter(cwd, cfg.knowledge ?? {}).blockFor(objetivo, arquivos);
    if (bloco) knowledge = bloco;
  }

  let graph: string | undefined;
  if (cfg.graphify?.enabled !== false) {
    const gq = new GraphQuery(cwd, cfg.graphify ?? {});
    const gc = new GraphContext(gq, {});
    const bloco = await gc.blockFor(objetivo);
    if (bloco) graph = bloco;
  }

  let lessons: string | undefined;
  try {
    const store = new LessonStore(cwd, {
      dir: cfg.lessons?.dir,
      indexPath: cfg.lessons?.index,
    });
    const retriever = new LessonRetriever(store, {
      maxPerPrompt: cfg.lessons?.maxPerPrompt,
      maxTokens: cfg.lessons?.maxTokens,
    });
    const bloco = retriever.blockFor(objetivo, arquivos);
    if (bloco) lessons = bloco;
  } catch {
    // sem lições legíveis: segue sem o bloco
  }

  // Condições conhecidas da base (o que já falha e NÃO revalidar). O repo sai
  // dos arquivos alterados (primeiro segmento) — sem repo, o bloco só entra
  // com termo em comum e evita vazar para toda task.
  let baseline: string | undefined;
  try {
    const repo = repoFromFiles(arquivos, Object.keys((cfg as { repos?: Record<string, unknown> }).repos ?? {}));
    const store = new KnownBaselineStore(cwd, {
      dir: cfg.baseline?.dir,
      indexPath: cfg.baseline?.index,
    });
    const bloco = store.blockFor(repo, objetivo, cfg.baseline?.maxTokens);
    if (bloco) baseline = bloco;
  } catch {
    // sem baseline legível: segue sem o bloco
  }

  let map: string | undefined;
  if (stageUsesRepoMap(stage)) {
    try {
      map = RepoIndex.readOrRefresh(cwd);
    } catch {
      map = undefined;
    }
  }

  return { knowledge, graph, lessons, baseline, map };
}

/**
 * Repo de uma task: primeiro segmento do caminho quando ele é um repo que o
 * alvo declara em `repos` (o harness não conhece nome de repositório).
 */
function repoFromFiles(arquivos: string[], reposDeclarados: string[]): string | undefined {
  for (const a of arquivos) {
    const seg = a.split('/')[0];
    if (seg && reposDeclarados.includes(seg)) return seg;
  }
  return undefined;
}

/** Só as etapas que decidem "onde atuar" recebem o mapa estrutural completo. */
function stageUsesRepoMap(stage: StageName): boolean {
  return stage === 'plan' || stage === 'spec' || stage === 'design' || stage === 'constraints';
}

async function runStage(args: RunStageArgs): Promise<void> {
  const { env, flags, stage, taskId, userText } = args;
  const session = buildSession(env, flags, stage, args.deps ?? {});
  const now = session.deps.now ?? (() => new Date());

  // In dry-run we don't need a persisted task; fall back to a synthetic one.
  let task: ExecutionRecord;
  if (flags.dryRun) {
    task = (await args.ensureTask().catch(() => null)) ?? createExecutionRecord(taskId, userText);
  } else {
    task = await args.ensureTask();
  }

  const usesTools = stageUsesTools(stage);

  // AUD-010: a área do diff pode escolher a persona mais capacitada (agents.routing).
  const routingRules = ((session.local.config.agents as { routing?: RoutingRule[] } | undefined)?.routing ?? []);
  const routed = routePersona(stage, task.filesChanged ?? [], routingRules);
  if (routed.matched) log.info(renderRouting(routed));
  const cheap = await cheapContextFor(session, stage, task, userText);
  const systemPrompt = session.assembler.buildSystemPrompt(stage, task, {
    hasTools: usesTools,
    knowledge: cheap.knowledge,
    graph: cheap.graph,
    lessons: cheap.lessons,
    baseline: cheap.baseline,
    objective: `${task.description ?? ''} ${userText}`.trim(),
  });
  // OFF-003: contexto comum da demanda (briefing do card + lições + baseline) no
  // system prompt do primário e (abaixo) dos especialistas do fan-out.
  const promptComContexto = args.contextExtra && args.contextExtra.trim().length > 0
    ? `${systemPrompt}\n\n${args.contextExtra.trim()}`
    : systemPrompt;
  const modelBase = resolveStageModel(stage, session.local.config, env, flags.model, flags.demand);
  // AUD-010: a regra de área (`agents.routing`) vence o modelo da etapa quando casa.
  const model = routed.model ?? modelBase;
  const modelFallbacks = resolveStageModelFallbacks(env);
  const tuning = resolveStageTuning(stage, session.local.config);
  const mcpTools = resolveStageMcpTools(stage, session.local.config);

  // Effort vem da mesma alocação que escolheu o modelo (byDemand > byStage):
  // sem isto, o `effort` declarado no contrato nunca chegava à CLI do Kiro.
  const effort = resolveStageEffort(stage, session.local.config, flags.demand);

  if (flags.dryRun) {
    const mcpCount = session.registry.list().length;
    log.info(
      `[DRY-RUN] stage=${stage} task=${taskId} provider=${session.provider.name} ` +
        `model=${model ?? '(default)'} mcpServers=${mcpCount}` +
        (mcpTools ? ` mcpTools=${mcpTools.length}` : ''),
    );
    // Guide (Böckeler): mostra o plano de fan-out ANTES de gastar — com o
    // modelo PRÓPRIO de cada especialista (mesma fonte do run real).
    const alocDry = resolveStageSpecialists(stage, session.local.config, model);
    const specModelsDry: Record<string, string | undefined> = {};
    for (const a of alocDry) if (a.agent) specModelsDry[a.agent] = a.model;
    const fanOutPlan = buildFanOutPlan(
      stage as StageName,
      { agent: undefined, model },
      specModelsDry,
      flags.sequential === true,
    );
    log.info(`[DRY-RUN] ${renderFanOutLine(fanOutPlan)}`);
    console.log('\n===== SYSTEM PROMPT (' + promptComContexto.length + ' chars) =====\n');
    console.log(promptComContexto);
    console.log('\n===== USER TASK =====\n');
    console.log(withStackHint(env, userText));
    return;
  }

  const orchestrator = new Orchestrator();
  const mcp = createMcpManager(session);
  const maxIterations = flags.maxIterations
    ? Number(flags.maxIterations)
    : env.HARNESS_MAX_ITERATIONS;

  log.info(
    `Stage "${stage}" · task "${taskId}" · provider "${session.provider.name}" · model "${model ?? 'default'}"`,
  );

  // Build specialist prompts for fan-out stages (review/ship).
  // Build specialist prompts for fan-out stages (review/ship).
  // Modelo PRÓPRIO por especialista via `agents.byStage.<etapa>.specialists[]`
  // (AgentAllocator.resolveSpecialists); sem declaração, herda o do primário.
  const stageCfg = STAGE_CONFIG[stage];
  const allocEspecialistas = resolveStageSpecialists(stage, session.local.config, model);
  const specialistDefs = (stageCfg.specialists ?? []).map((agentPath) => {
    const persona = agentPath.split('/').pop()?.replace('.json', '') ?? agentPath;
    const aloc = allocEspecialistas.find((a) => a.agent === persona);
    return {
      persona,
      systemPrompt: `${session.assembler.getCorePrompt()}\n\n${session.assembler.buildSpecialistPrompt(agentPath)}` + (args.contextExtra && args.contextExtra.trim().length > 0 ? `\n\n${args.contextExtra.trim()}` : ''),
      ...(aloc?.model ? { model: aloc.model } : {}),
      ...(aloc ? { enableTools: aloc.enableTools === true } : {}),
    };
  });

  const runOpts = {
    provider: session.provider,
    systemPrompt: promptComContexto,
    userTask: withStackHint(env, userText),
    persona: routed.agent ?? stagePersona(stage),
    stage,
    taskMemory: session.memory,
    task,
    mcp,
    registry: session.registry,
    maxIterations,
    enableTools: usesTools,
    // PHASE-02 U7: caminho único da chamada de ferramenta (ToolExecutor).
    toolRuntime: true,
    model,
    modelFallbacks,
    tuning: { ...tuning, ...(effort ? { effort } : {}) },
    mcpTools,
    // MON-001/MON-006: telemetria do monitor interativo (0 crédito; JSONL SSOT).
    // CENTRALIZADO: grava no monitor do harness (qualquer projeto) + espelho.
    events: new EventBus(defaultEventLogPath(env.cwd), { centralCwd: env.cwd }),
    // A demanda (fluxo no monitor) é a spec; `--demand` é o TIPO (User Story,
    // Ticket…) e virava traceId "User Story" para toda demanda daquele tipo.
    traceId: flags.spec ?? taskId,
    // PHASE-01A U7: trilha de auditoria por execução (chamadas de ferramenta).
    audit: (entry: { at: string; event: string; [k: string]: unknown }) => appendAudit(path.basename(env.cwd), entry),
  };

  const inicioEtapa = now().toISOString();

  // MON-004: transição de etapa — a persona "sai" da sala anterior e "entra"
  // na sala desta etapa. Emitido no EventBus (mesmo JSONL do monitor) para o
  // escritório 3D animar a travessia e a timeline da demanda.
  const flowTraceId = flags.spec ?? taskId;
  const transition = nextStageTransition(env.cwd, flowTraceId, stage);
  const emitStage = (state: 'start' | 'done' | 'blocked'): void => {
    try {
      runOpts.events.emitAgent(
        stageTransitionEvent({
          traceId: flowTraceId,
          from: transition.from,
          to: transition.to,
          state,
          actor: 'agent',
          ...(model ? { model } : {}),
        }),
      );
    } catch {
      // observabilidade nunca derruba a execução
    }
  };
  emitStage('start');
  rememberStage(env.cwd, flowTraceId, stage);

  // ── `--runner cline` (Opção A do 6.4) ─────────────────────────────────────
  // O plano interno NÃO tem ferramenta de arquivo (só `repo_map`/`tools_search`):
  // quem ESCREVE código é o chat. Para `code`/`simplify`, o `--runner cline`
  // delega ao Cline CLI (deepseek etc.) no diretório do alvo, com o escopo do
  // prompt fechado ("não leia fora da worktree" — evita o loop de exploração
  // medido no 6.4). `review`/`ship` são julgamento: ficam no provider do harness.
  const clineStage = stage === 'code' || stage === 'simplify';
  const runnerCline = (flags.runner ?? 'stage') === 'cline' && clineStage;
  // `--runner cli`: o CLI que o ALVO declara em `agents.cli` (genérico — cline,
  // kiro-cli, claude, codex…). Mesmo lugar do cline: só escreve em code/simplify.
  const runnerCli = (flags.runner ?? 'stage') === 'cli' && clineStage;

  let result: Awaited<ReturnType<Orchestrator['run']>>;
  try {
    if (runnerCline || runnerCli) {
      const { runClineCli } = await import('../agents/runtimes/ClineCliRuntime.js');
      const escopo = (task.filesChanged ?? []).filter(Boolean).join(', ');
      const promptCline = [
        orientationFor({ etapa: stage }),
        '',
        promptComContexto,
        '',
        '=== TAREFA ===',
        userText,
        ...(escopo ? [`Escopo (só mexa nestes caminhos): ${escopo}`] : []),
        `Diretório de trabalho (raiz): ${env.cwd}`,
        'Leia e escreva SÓ dentro do diretório de trabalho acima. Não abra arquivos ' +
          'de outros repositórios nem caminhos absolutos fora dele. Deixe o diff dentro do escopo e resuma o que fez.',
      ].join('\n');
      if (runnerCli) {
        const { CliAgentRuntime } = await import('../agents/runtimes/CliAgentRuntime.js');
        const rt = new CliAgentRuntime(env.cwd);
        if (!rt.config) throw new Error(`--runner cli: ${rt.unavailableReason}`);
        const rr = await rt.run({ agentId: `cli:${taskId}`, role: 'developer', taskId, goal: userText, systemPrompt: '', userTask: promptCline, model: flags.model ?? model, cwd: env.cwd });
        log.info(`[runner cli] stage=${stage} status=${rr.status}`);
        result = { finalText: rr.summary, iterations: 1, toolCallsExecuted: 0, hitIterationCap: rr.status === 'failed' } as Awaited<ReturnType<Orchestrator['run']>>;
      } else {
      const clineRes = await runClineCli(promptCline, {
        cwd: env.cwd,
        provider: flags.provider ?? 'openai',
        model: flags.model ?? model ?? 'deepseek-flash',
        trust: true,
        timeoutMs: 20 * 60_000,
      });
      log.info(
        `[runner cline] stage=${stage} ok=${clineRes.ok} iterações=${clineRes.iterations ?? '-'}` +
          (clineRes.usage ? ` in=${clineRes.usage.inputTokens ?? 0} out=${clineRes.usage.outputTokens ?? 0}` : ''),
      );
      result = {
        finalText: clineRes.text,
        iterations: clineRes.iterations ?? 0,
        toolCallsExecuted: 0,
        hitIterationCap: !clineRes.ok,
      } as Awaited<ReturnType<Orchestrator['run']>>;
      if (clineRes.usage) {
        await session.memory.appendCost(taskId, {
          stage,
          model: flags.model ?? model ?? 'deepseek-flash',
          effort: effort ?? 'n/a',
          credits: creditFor(flags.model ?? model, session.local.config.agents?.credits as Record<string, number>),
          units: clineRes.iterations ?? 1,
          at: now().toISOString(),
        });
      }
      } // fim do `else` do --runner cline
    } else if (specialistDefs.length > 0) {
      result = await orchestrator.runFanOut(runOpts, specialistDefs, flags.sequential === true);
    } else {
      result = await orchestrator.run(runOpts);
    }
  } catch (err) {
    emitStage('blocked');
    throw err;
  }
  emitStage(result.hitIterationCap ? 'blocked' : 'done');
  const fimEtapa = now().toISOString();

  // MON-001: janela da etapa em `windows.json` → `ai ops cost --kiro` atribui o
  // crédito à etapa/persona (em vez de cair em `nao-atribuido`).
  appendStageWindow(env.cwd, {
    etapa: stage,
    persona: runOpts.persona,
    inicio: inicioEtapa,
    fim: fimEtapa,
  });

  await session.memory.setStatus(taskId, statusForStage(stage, result.hitIterationCap));
  if (stage === 'plan') {
    await session.memory.setArchitectureDecision(taskId, result.finalText);
  }
  const files = extractFilesFromText(result.finalText);
  if (files.length > 0) await session.memory.addFiles(taskId, files);

  // ── Medição de custo por etapa ─────────────────────────────────────────────
  // Registra o que ESTA etapa gastou: modelo, effort e multiplicador declarado
  // (`agents.credits`). `ai ops cost` soma por demanda e por fase. Sem isso a
  // tabela de custo era aplicada mas invisível — economia virava opinião.
  const alocado = allocatedForStage(stage, session.local.config, flags.demand);
  await session.memory.appendCost(taskId, {
    stage,
    model: model ?? alocado.model ?? '(default)',
    effort: effort ?? alocado.effort,
    credits: creditFor(model ?? alocado.model, session.local.config.agents?.credits as Record<string, number>),
    units: 1,
    at: now().toISOString(),
  });

  // OFF-003: o resultado vai para o artefato da spec (ex.: `## Abordagem` no requisito).
  if (args.onResult) {
    try {
      args.onResult(result.finalText);
    } catch {
      // persistência do rascunho é observabilidade; nunca derruba a etapa
    }
  }

  outputResult(flags, result.finalText, {
    stage,
    taskId,
    model: model ?? '(default)',
    iterations: result.iterations,
    toolCalls: result.toolCallsExecuted,
    hitCap: result.hitIterationCap,
  });
}

function outputResult(flags: CommonFlags, text: string, meta: Record<string, unknown>): void {
  if (flags.json) {
    console.log(JSON.stringify({ ...meta, result: text }, null, 2));
    return;
  }
  console.log('\n' + text + '\n');
  log.ok(
    `Concluído: stage=${meta.stage} iterações=${meta.iterations} toolCalls=${meta.toolCalls}` +
      (meta.hitCap ? ' (teto atingido)' : ''),
  );
}

export function registerCommands(program: Command, env: AppEnv): void {
  const addCommon = (cmd: Command): Command =>
    cmd
      .option('--provider <kind>', 'kiro | openai | claude')
      .option('--templates <path>', 'caminho dos templates Kiro V5')
      .option('--dry-run', 'apenas monta e mostra o prompt (sem chamar o modelo)')
      .option('--json', 'saída em JSON')
      .option('--max-iterations <n>', 'teto de iterações do loop ReAct')
      .option('--mcp-from-kiro', 'herdar MCPs de ~/.kiro/settings/mcp.json')
      .option('--model <name>', 'override do modelo para esta execução')
      .option('--sequential', 'especialistas em sequência (modo econômico)')
      .option('--demand <tipo>', 'tipo de demanda (Ticket, Incident, User Story, Improvement) — usa agents.byDemand')
      .option('--runner <nome>', 'quem executa a etapa que escreve: stage (plano interno) | cline (Cline CLI) | cli (CLI declarado em agents.cli do alvo)', 'stage');

  /**
   * Nome antigo: continua funcionando, avisa no stderr e não aparece no `--help`.
   * A superfície visível é a do docs/glossario.md — `npm run check:cli` confere.
   */
  const deprecate = (cmd: Command, novo: string): Command =>
    cmd
      .hook('preAction', () => {
        log.warn(`"${cmd.name()}" está depreciado — use \`${novo}\`.`);
      });

  // ── Handlers: uma implementação por intenção ──────────────────────────────
  // O nome novo e o antigo chamam o MESMO handler: não existem dois caminhos
  // para o mesmo trabalho.

  const hPlan = async (taskId: string, requisito: string, opts: CommonFlags): Promise<void> => {
    const memory = new ExecutionMemory(env.cwd);
    // OFF-003 CA-4: o `plan draft` recebe a `## Abordagem` (via requisito) como
    // contexto comum e grava o desenho nos artefatos do plano.
    const contexto = (() => {
      try {
        const dir = findSpec(env.cwd, taskId).dir;
        return fs.readFileSync(path.join(dir, 'requisito.md'), 'utf8').trim().slice(0, 12000) || undefined;
      } catch {
        return undefined;
      }
    })();
    await runStage({
      env,
      flags: opts,
      stage: 'plan',
      taskId,
      userText: requisito,
      ...(contexto ? { contextExtra: contexto } : {}),
      onResult: (texto) => gravarAbordagemNaSpec(env.cwd, taskId, texto, 'desenho.md', 'Desenho (rascunho)'),
      ensureTask: () =>
        memory.update(taskId, (t) => {
          if (!t.description) t.description = requisito;
        }),
    });
  };

  const hCode = async (
    taskId: string,
    instrucao: string,
    opts: CommonFlags & { spec?: string; semSpec?: boolean },
  ): Promise<void> => {
    const memory = new ExecutionMemory(env.cwd);

    // O código não começa sem spec aprovada (G1) — e sem G2 quando o plano tem
    // risco. `--sem-spec` existe para manutenção declarada, e fica registrado.
    if (opts.spec) {
      let gates = checkCodeGates(env.cwd, opts.spec);

      // AUD-008: com `--auto` e autonomy.enabled, o gate de máquina aprova a spec
      // (DoR verde) e o código segue sem pausa humana. O rastro fica no frontmatter.
      if (!gates.ok && opts.auto) {
        const permitido = autoAllowed(env.cwd, opts.auto, opts.spec);
        if (permitido.ok) {
          const registro = findSpec(env.cwd, opts.spec);
          const doc = readSpecDocument(registro.dir);
          applyAutoApproval(doc, { motivo: 'gate G1 por --auto' });
          log.ok(`G1 auto: spec ${opts.spec} aprovada pelo harness (autonomy.enabled)`);
          gates = checkCodeGates(env.cwd, opts.spec);
        }
      }

      if (!gates.ok) {
        for (const motivo of gates.motivos) log.err(motivo);
        throw new Error(`código bloqueado: gate(s) pendente(s) para ${opts.spec}`);
      }

      await memory.appendQaFeedback(
        taskId,
        `código sob spec ${opts.spec} (critérios sha ${gates.spec?.sha.slice(0, 12) ?? '-'}, plano ${gates.spec?.front.plano_aprovado_por ?? '-'})`,
      );
      log.ok(`G1 ok · ${opts.spec} · sha ${gates.spec?.sha.slice(0, 12)}`);
    } else if (!opts.semSpec) {
      throw new Error(
        'código exige spec aprovada: use `--spec <ID>` (rode `ai spec approve` antes) ou `--sem-spec` para manutenção declarada.',
      );
    } else {
      log.warn('--sem-spec: gate G1 não verificado (manutenção declarada).');
    }

    await runStage({
      env,
      flags: opts,
      stage: 'code',
      taskId,
      userText: instrucao,
      ensureTask: () => memory.require(taskId),
    });

    // Keep quality left: o defeito barato aparece aqui, não na auditoria (0 crédito).
    const cfgLocal = LocalContextLoader.load(env.cwd).config as {
      verification?: { fastCheck?: FastCheckPolicy };
      audit?: unknown;
    };
    const rapido = cfgLocal.verification?.fastCheck;
    if (rapido?.enabled && !opts.dryRun) {
      const auditoria = resolveAuditContract(cfgLocal.audit);
      const resultado = await runFastCheck({
        root: env.cwd,
        policy: rapido,
        baseBranches: auditoria.baseBranches ?? ['develop'],
        weakened: auditoria.weakened,
        only: opts.repo ? [opts.repo] : undefined,
      });
      console.log(renderFastCheck(resultado));
      await memory.appendQaFeedback(taskId, renderFastCheck(resultado).slice(0, 2000));
      if (!resultado.ok) {
        throw new Error(`etapa code não fechou: ${resultado.problems.length} problema(s) no check rápido (corrija e rode de novo)`);
      }
    }
  };

  const hRework = async (taskId: string, feedback: string, opts: CommonFlags): Promise<void> => {
    const memory = new ExecutionMemory(env.cwd);
    await memory.appendQaFeedback(taskId, `Rework solicitado: ${feedback}`);
    await runStage({
      env,
      flags: opts,
      stage: 'rework',
      taskId,
      userText: feedback,
      ensureTask: () => memory.require(taskId),
    });
  };

  const hSync = async (taskId: string, opts: CommonFlags): Promise<void> => {
    const memory = new ExecutionMemory(env.cwd);
    await runStage({
      env,
      flags: opts,
      stage: 'sync',
      taskId,
      userText: 'Sincronize o repositório: resolva conflitos lógicos e alinhe com a sprint.',
      ensureTask: () => memory.require(taskId),
    });
  };

  const hQa = async (taskId: string, opts: CommonFlags): Promise<void> => {
    const session = buildSession(env, opts, 'qa');
    const task = await session.memory.require(taskId);
    const local = LocalContextLoader.load(env.cwd);
    const stack = detectStack(env.cwd, local.config);

    if (stack.readinessCmd) {
      stack.testCmd = stack.readinessCmd;
      stack.lintCmd = undefined;
    }

    const cheap = await cheapContextFor(session, 'qa', task, '');
    const systemPrompt = session.assembler.buildSystemPrompt('qa', task, {
      hasTools: true,
      knowledge: cheap.knowledge,
      graph: cheap.graph,
      lessons: cheap.lessons,
      objective: task.description ?? '',
    });
    const orchestrator = new Orchestrator();
    const maxIterations = opts.maxIterations
      ? Number(opts.maxIterations)
      : env.HARNESS_MAX_ITERATIONS;

    log.info(`QA · task "${taskId}" · stack "${stack.name}"`);

    // AUD-005: o julgamento de `qa` é multi-perspectiva (`STAGE_CONFIG.qa.specialists`:
    // code-reviewer, security-auditor, architecture-reviewer). Antes o QALoop só
    // chamava `orchestrator.run` — a perspectiva única do test-engineer.
    const qaSpecDefs = (STAGE_CONFIG.qa.specialists ?? []).map((agentPath) => {
      const persona = agentPath.split('/').pop()?.replace('.json', '') ?? agentPath;
      const aloc = resolveStageSpecialists('qa', local.config, undefined).find((a) => a.agent === persona);
      return {
        persona,
        systemPrompt: `${session.assembler.getCorePrompt()}

${session.assembler.buildSpecialistPrompt(agentPath)}`,
        ...(aloc?.model ? { model: aloc.model } : {}),
        ...(aloc ? { enableTools: aloc.enableTools === true } : {}),
      };
    });
    if (qaSpecDefs.length > 0) {
      const fanout = await orchestrator.runFanOut(
        {
          provider: session.provider,
          systemPrompt,
          userTask: `Julgue a cobertura dos critérios do task ${taskId}: ${task.description ?? ''}`,
          persona: stagePersona('qa'),
          stage: 'qa',
          taskMemory: session.memory,
          task,
          mcp: createMcpManager(session),
          registry: session.registry,
          maxIterations,
          enableTools: true,
        },
        qaSpecDefs,
        opts.sequential === true,
      );
      await session.memory.appendQaFeedback(taskId, `QA fan-out: ${fanout.finalText}`);
    }

    const qa = new QALoop();
    const result = await qa.run({
      cwd: env.cwd,
      provider: session.provider,
      orchestrator,
      taskMemory: session.memory,
      task,
      stack,
      systemPrompt,
      maxAttempts: 3,
      runFix: async (messages) => {
        const mcp = createMcpManager(session);
        const r = await orchestrator.run({
          provider: session.provider,
          systemPrompt: messages[0]?.content ?? systemPrompt,
          userTask: messages[1]?.content ?? '',
          persona: 'developer',
          stage: 'code',
          taskMemory: session.memory,
          task,
          mcp,
          registry: session.registry,
          maxIterations,
          enableTools: false,
        });
        return r.finalText;
      },
    });

    outputResult(opts, result.lastOutput || (result.passed ? 'QA passou.' : 'QA falhou.'), {
      stage: 'qa',
      taskId,
      passed: result.passed,
      attempts: result.attempts,
      iterations: 0,
      toolCalls: 0,
      hitCap: false,
    });
  };

  /** Etapa guiada por modelo (review, ship, design, ...). */
  const hStage =
    (stage: StageName, defaultText = '', textArgName?: string, requiresTask = true) =>
    async (...params: unknown[]): Promise<void> => {
      const opts = params[params.length - 2] as CommonFlags;
      const taskId = params[0] as string;
      let text = textArgName ? (params[1] as string) : defaultText;
      const memory = new ExecutionMemory(env.cwd);
      // Etapa de julgamento com --spec/--repo: o harness monta o pacote de
      // evidência (critérios + diff) em vez de mandar um pedido vazio ao modelo.
      const pacote = opts.spec || opts.repo ? judgmentPacket(env.cwd, opts) : undefined;
      if (pacote) text = `${pacote}\n\n${text || `Julgue a mudança acima na etapa ${stage}.`}`.trim();
      await runStage({
        env,
        flags: opts,
        stage,
        taskId,
        userText: text,
        ensureTask:
          requiresTask && !pacote
            ? () => memory.require(taskId)
            : () =>
                memory.update(taskId, (t) => {
                  if (!t.description) t.description = opts.spec ? `${stage} da spec ${opts.spec}` : text.slice(0, 200);
                }),
      });
    };

  const hIndex = (opts: { check?: boolean; json?: boolean; print?: boolean }): void => {
    if (opts.check) {
      const stale = RepoIndex.isStale(env.cwd);
      if (opts.json) console.log(JSON.stringify({ stale }));
      else if (stale) log.warn('Mapa desatualizado — rode `ai ops index`.');
      else log.ok('Mapa atualizado.');
      if (stale) process.exitCode = 1;
      return;
    }

    const map = RepoIndex.readOrRefresh(env.cwd);
    const tokens = Math.round(map.length / 4);

    if (opts.print) console.log(map);

    if (opts.json) {
      console.log(JSON.stringify({ chars: map.length, tokens, path: RepoIndex.mapPath(env.cwd) }));
      return;
    }
    log.ok(`Mapa gerado: ${map.length} chars (~${tokens} tokens) em ${RepoIndex.mapPath(env.cwd)}`);
  };

  const hDoctor = async (opts: { probe?: boolean; json?: boolean }): Promise<void> => {
    const report = buildDoctorReport(env);

    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else console.log('\n' + formatDoctorReport(report) + '\n');

    if (opts.probe) {
      const probe = await probeModels(env);
      if (opts.json) console.log(JSON.stringify({ probe }, null, 2));
      else reportModelsProbe(probe, report.model);
    }
  };

  const hModels = async (opts: { json?: boolean }): Promise<void> => {
    const report = buildDoctorReport(env);
    const probe = await probeModels(env);
    if (opts.json) {
      console.log(JSON.stringify(probe, null, 2));
      return;
    }
    reportModelsProbe(probe, report.model);
  };

  const hDashboard = async (opts: { port?: string; dir?: string; noOffice?: boolean }): Promise<void> => {
    const cwd = opts.dir ? path.resolve(opts.dir) : env.cwd;
    // Opção A: sobe o `agent-office-3d` (escritório 3D) e a home do dashboard
    // redireciona para ele; a API/SSE do harness continua nesta porta.
    if (!opts.noOffice) {
      const office = await ensureOfficeService();
      if (office.running) log.info(`agent-office-3d: ${office.url}/#/office`);
      else if (office.reason) log.warn(`agent-office-3d indisponível — usando o campus embutido (${office.reason})`);
    }
    await startDashboard({ cwd, port: opts.port ? Number(opts.port) : undefined, noOfficeRedirect: opts.noOffice });
    log.info('Pressione Ctrl+C para encerrar o dashboard.');
  };

  // ── Superfície: spec · plan · build · verify · fix · ops ────────────────────

  const specNs = registerSpecCommand(program, env);
  const planNs = registerPlanCommand(program, env);

  // OFF-003 CA-2/CA-3: o `spec draft` recebe o contexto comum da demanda (o
  // requisito que já traz o briefing do card/mapa/lições/baseline) e grava o
  // resultado como `## Abordagem` + CA candidatos no próprio requisito.
  const specDirOf = (cwd: string, specId: string): string | undefined => {
    try {
      return findSpec(cwd, specId).dir;
    } catch {
      return undefined;
    }
  };
  const contextoDaSpec = (cwd: string, specId: string): string | undefined => {
    const dir = specDirOf(cwd, specId);
    if (!dir) return undefined;
    try {
      const texto = fs.readFileSync(path.join(dir, 'requisito.md'), 'utf8');
      return texto.trim().length > 0 ? texto.slice(0, 12000) : undefined;
    } catch {
      return undefined;
    }
  };
  const hSpec = async (specId: string, instrucao: string, opts: CommonFlags): Promise<void> => {
    const taskId = `spec-${specId}`;
    const memory = new ExecutionMemory(env.cwd);
    const contextExtra = contextoDaSpec(env.cwd, specId);
    await runStage({
      env,
      flags: opts,
      stage: 'spec',
      taskId,
      userText: instrucao,
      ...(contextExtra ? { contextExtra } : {}),
      onResult: (texto) => gravarAbordagemNaSpec(env.cwd, specId, texto),
      ensureTask: () =>
        memory.update(taskId, (t) => {
          if (!t.description) t.description = instrucao;
        }),
    });
  };

  // AUD-003: a criação da spec pelo modelo usa o fan-out da etapa `spec`
  // (context-gatherer + risk-analyst + test-engineer) via `runStage`.
  addCommon(
    specNs
      .command('draft')
      .argument('<id>')
      .argument('[instrucao]')
      .description('Rascunho de requisitos pelo modelo com fan-out dos especialistas da etapa spec'),
  ).action(hSpec);

  addCommon(
    planNs
      .command('draft')
      .argument('<id>')
      .argument('[instrucao]')
      .description('Rascunho do desenho pelo modelo (opcional; o humano edita depois)'),
  ).action(hPlan);

  const build = program
    .command('build')
    .description('Execução: implementar, revisar, simplificar, entregar, desenhar, auditar');

  const asCode = (cmd: Command): Command =>
    addCommon(
      cmd
        .argument('<taskId>')
        .argument('<instrucao>')
        .option('--spec <id>', 'spec aprovada que autoriza este código (G1; G2 quando houver risco)')
        .option('--sem-spec', 'manutenção declarada sem spec (o gate G1 não é verificado)')
        .option('--auto', 'com --spec: aprova a spec pelo gate de máquina se autonomy.enabled (sem pausa humana)')
        .description('Implementa (developer + TDD) — exige spec aprovada'),
    ).action(hCode);
  const withPacket = (cmd: Command): Command =>
    cmd
      .option('--spec <id>', 'critérios desta spec entram no pacote de evidência')
      .option('--repo <nome>', 'diff deste repositório (de `repos`) entra no pacote (default: o da spec)')
      .option('--evidence <arquivo...>', 'saída real de verificação já executada (testes, typecheck) anexada ao pacote');
  const asReview = (cmd: Command): Command =>
    addCommon(withPacket(cmd.argument('<taskId>').description('Revisão em 5 eixos (code-reviewer + security + arch)')))
      .action(hStage('review'));
  const asSimplify = (cmd: Command): Command =>
    addCommon(withPacket(cmd.argument('<taskId>').description('Simplifica sem mudar comportamento')))
      .action(hStage('simplify'));
  const asShip = (cmd: Command): Command =>
    addCommon(withPacket(cmd.argument('<taskId>').description('Checklist de pré-lançamento (go/no-go)')))
      .action(hStage('ship'));
  const asConstraints = (cmd: Command): Command =>
    addCommon(cmd.argument('<taskId>').description('Define a barra de qualidade do projeto'))
      .action(hStage('constraints'));
  const asWebperf = (cmd: Command): Command =>
    addCommon(cmd.argument('<taskId>').description('Auditoria de performance web'))
      .action(hStage('webperf'));
  const asDebug = (cmd: Command): Command =>
    addCommon(cmd.argument('<taskId>').argument('<bug>').description('Debug guiado por root-cause'))
      .action(hStage('debug', '', 'bug'));
  const asDesign = (cmd: Command): Command =>
    addCommon(
      cmd
        .argument('<taskId>')
        .argument('<prototipo>')
        .description('Analisa protótipo (Figma MCP ou screenshot) → spec de UI'),
    ).action(hStage('design', '', 'prototipo', false));
  const asDesignReview = (cmd: Command): Command =>
    addCommon(cmd.argument('<taskId>').description('Fidelidade implementação × protótipo'))
      .action(hStage('design-review'));
  const asDesignCode = (cmd: Command): Command =>
    addCommon(cmd.argument('<taskId>').argument('<instrucao>').description('Implementa UI fiel ao design'))
      .action(hStage('design-code'));

  asCode(build.command('code'));
  asReview(build.command('review'));
  asSimplify(build.command('simplify'));
  asShip(build.command('ship'));
  asConstraints(build.command('constraints'));
  asWebperf(build.command('webperf'));
  asDebug(build.command('debug'));
  asDesign(build.command('design'));
  asDesignReview(build.command('design-review'));
  asDesignCode(build.command('design-code'));

  const verify = program
    .command('verify')
    .description('Verificação: prontidão, jornadas e provas dos critérios');

  verify
    .command('ready')
    .argument('[taskId]', 'id da execução')
    .description('Roda o "definition of done" declarado pelo alvo (verification.readiness)')
    .option('--json', 'saída em JSON')
    .option('--dir <path>', 'diretório do repositório (default: cwd)')
    .action((taskId: string | undefined, opts: { json?: boolean; dir?: string }) =>
      runE2ECommand(taskId, { ...opts, readiness: true }, env),
    );

  registerE2ECommand(verify, env);
  registerApiCommand(verify, env);
  registerDocsCommand(verify, env);
  registerAuditCommand(verify);
  registerProofsCommand(verify, env);
  registerFixCommand(program, env);
  registerRunCommands(program);

  const ops = program.command('ops').description('Ferramentas: configuração, modelos, mapa e dashboard');

  const asIndex = (cmd: Command): Command =>
    cmd
      .description('Gera/atualiza o mapa do repositório (.harness/context/repo-map.md)')
      .option('--check', 'sai com código 1 se o mapa estiver desatualizado (CI)')
      .option('--json', 'métricas em JSON')
      .option('--print', 'imprime o mapa completo')
      .action(hIndex);
  const asDoctor = (cmd: Command): Command =>
    cmd
      .description('Mostra a configuração efetiva de endpoint/modelo (env > context.json)')
      .option('--probe', 'também consulta GET /models no endpoint')
      .option('--json', 'saída em JSON')
      .action(hDoctor);
  const asModels = (cmd: Command): Command =>
    cmd
      .description('Lista os modelos que o endpoint configurado realmente expõe')
      .option('--json', 'saída em JSON')
      .action(hModels);
  const asDashboard = (cmd: Command): Command =>
    cmd
      .description('Sobe o dashboard local (http://127.0.0.1:3000) e o agent-office-3d (escritório 3D)')
      .option('--port <n>', 'porta HTTP')
      .option('--dir <path>', 'diretório do repositório (default: cwd)')
      .option('--no-office', 'não subir/redirecionar para o agent-office-3d (usar só a API/SSE e o campus embutido)')
      .action(hDashboard);

  asIndex(ops.command('index'));
  asDoctor(ops.command('doctor'));
  asModels(ops.command('models'));
  asDashboard(ops.command('dashboard'));
  registerLessonsCommands(ops);
  registerBaselineCommands(ops);
  registerMemoryCommands(ops);
  registerKnowledgeCommands(ops);
  registerUmbrellaCommands(ops);
  registerHookCommands(ops);
  registerApprovalCommands(ops);
  registerChatSandboxCommands(ops);
  registerOfficeCommands(ops);


  // ── Nomes antigos (ocultos): funcionam, avisam e saem na próxima versão ────

  deprecate(asCode(program.command('code', { hidden: true })), 'ai build code');
  deprecate(asReview(program.command('review', { hidden: true })), 'ai build review');
  deprecate(asSimplify(program.command('simplify', { hidden: true })), 'ai build simplify');
  deprecate(asShip(program.command('ship', { hidden: true })), 'ai build ship');
  deprecate(asConstraints(program.command('constraints', { hidden: true })), 'ai build constraints');
  deprecate(asWebperf(program.command('webperf', { hidden: true })), 'ai build webperf');
  deprecate(asDebug(program.command('debug', { hidden: true })), 'ai build debug');
  deprecate(asDesign(program.command('design', { hidden: true })), 'ai build design');
  deprecate(asDesignReview(program.command('design-review', { hidden: true })), 'ai build design-review');
  deprecate(asDesignCode(program.command('design-code', { hidden: true })), 'ai build design-code');

  registerE2ECommand(program, env, { deprecatedAs: 'ai verify e2e' });
  deprecate(asIndex(program.command('index', { hidden: true })), 'ai ops index');
  deprecate(asDoctor(program.command('doctor', { hidden: true })), 'ai ops doctor');
  deprecate(asModels(program.command('models', { hidden: true })), 'ai ops models');
  deprecate(asDashboard(program.command('dashboard', { hidden: true })), 'ai ops dashboard');

  addCommon(
    program
      .command('rework', { hidden: true })
      .argument('<taskId>')
      .argument('<feedback>')
      .description('(depreciado) use `ai fix --task --feedback`'),
  ).action(hRework);
  addCommon(
    program.command('sync', { hidden: true }).argument('<taskId>').description('(depreciado) sync de repositório'),
  ).action(hSync);
  addCommon(
    program.command('qa', { hidden: true }).argument('<taskId>').description('(depreciado) use `ai verify ready`'),
  ).action(hQa);
}

/**
 * OFF-003 CA-3: grava o rascunho na spec (`## Abordagem` no requisito, ou
 * `## Desenho (rascunho)` no desenho) — substitui a seção se já existir
 * (idempotente). Sem spec encontrada, não faz nada. 0 crédito (só escreve).
 */
export function gravarAbordagemNaSpec(
  cwd: string,
  specId: string,
  texto: string,
  arquivo: 'requisito.md' | 'desenho.md' = 'requisito.md',
  titulo = 'Abordagem',
): void {
  try {
    const registro = findSpec(cwd, specId);
    const destino = path.join(registro.dir, arquivo);
    const bloco = `\n## ${titulo}\n\n${texto.trim()}\n`;
    const atual = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8') : '';
    const inicio = atual.indexOf(`\n## ${titulo}\n`);
    let proximo = atual;
    if (inicio >= 0) {
      const resto = atual.slice(inicio + 1);
      const fim = resto.indexOf('\n## ', 1);
      proximo = atual.slice(0, inicio) + bloco + (fim >= 0 ? resto.slice(fim) : '');
    } else {
      proximo = `${atual.trimEnd()}${bloco}`;
    }
    fs.writeFileSync(destino, proximo.endsWith('\n') ? proximo : `${proximo}\n`, 'utf8');
    log.ok(`${specId}: ${titulo.toLowerCase()} gravada em ${path.relative(cwd, destino)}`);
  } catch {
    // spec ausente/sem permissão: o rascunho segue só na saída do comando
  }
}

/**
 * U2 (PHASE-00): reexporta `runStage` para os checks, SEM expor flag/env/contrato.
 * É o único ponto pelo qual um teste injeta `deps` (`FakeProvider`, fábrica de
 * MCP, relógio). A CLI continua usando `runStage` internamente, com `deps = {}`.
 */
export async function runStageForTest(args: RunStageArgs): Promise<void> {
  await runStage(args);
}
