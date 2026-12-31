import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { log } from '../core/logger.js';
import type { ProviderSelection } from '../config/env.js';
import { AuditContractSchema, validateAuditContract } from '../audit/AuditContract.js';
import { FlowConfigSchema } from '../hooks/FlowPolicy.js';

/**
 * Local Context Folder (.harness/) loader.
 *
 * Each application can drop a `.harness/` directory at its repo root to steer
 * the agent autonomously, keeping the harness itself 100% generic:
 *
 *   .harness/context.json      | context.jsonc | .harnessai | .harnessrc
 *      → metadata: provider, architecture rules, lint/test commands, mcpServers
 *   .harness/instructions.md
 *      → app-specific style guides appended to the System Prompt
 */

const LocalConfigSchema = z.object({
  /**
   * Wire format for this app. `auto` (or omitted) lets the harness infer it
   * from the endpoint configured in `.env` — so an app can stay provider-neutral
   * and still own its choice here.
   */
  provider: z.enum(['auto', 'kiro', 'openai', 'claude']).optional(),
  architectureRules: z.array(z.string()).optional(),
  lintCommand: z.string().optional(),
  testCommand: z.string().optional(),
  buildCommand: z.string().optional(),
  styleGuide: z.string().optional(),
  /** Per-app MCP servers (same shape as Kiro's mcp.json `mcpServers`). */
  mcpServers: z.record(z.string(), z.any()).optional(),

  // ── Model & per-stage tuning (cost optimization) ──────────────────────────
  /** Model to use per stage/persona. Keys are stage names (plan, code, qa, ...). */
  models: z.record(z.string(), z.string()).optional(),
  /** Fallback model when a stage isn't in `models`. */
  defaultModel: z.string().optional(),
  /** Optional provider override per stage (e.g. { code: "groq" }). */
  providerByStage: z.record(z.string(), z.enum(['auto', 'kiro', 'openai', 'claude'])).optional(),
  /** U6: opções de custo (atribuição por etapa). */
  cost: z
    .object({
      /** IDs que NÃO viram demanda no `ai ops cost --kiro` (viram `sem-id`). */
      excludeIds: z.array(z.string()).optional(),
    })
    .optional(),
  /** PHASE-01A U2: política de segurança do alvo (PolicyStore). Campos opcionais. */
  security: z
    .object({
      commands: z.record(z.string(), z.object({ argv: z.array(z.string().min(1)).min(1) })).optional(),
      credentials: z.record(z.string(), z.array(z.string())).optional(),
      baseEnv: z.array(z.string()).optional(),
      failMode: z.record(z.enum(['remote-write', 'destructive', 'exec', 'read']), z.enum(['closed', 'open'])).optional(),
      trustedBinaries: z.record(z.string(), z.array(z.string())).optional(),
      /** PHASE-01B U3: sandbox `bwrap` — enforce|warn|none. */
      sandbox: z.object({ mode: z.enum(['enforce', 'warn', 'none']).optional(), chat: z.enum(['required', 'recommended']).optional() }).optional(),
    })
    .strict()
    .optional(),
  /**
   * CLN-001: `providerId` do Cline por etapa (ex.: { spec: "anthropic",
   * code: "openai-compatible" }). É o nome que o Cline conhece
   * (`~/.cline/data/settings/providers.json`), não o wire format do harness —
   * por isso é string livre e não o enum de `providerByStage`.
   *
   * O `ai ops cline sync-agents` usa isto para o `providerId` dos agentes
   * `.cline/agents/harness-<etapa>.yaml`; sem a chave, o agente herda o
   * provedor do chat (modo 1-provedor preservado).
   */
  clineProviderByStage: z.record(z.string(), z.string()).optional(),
  /**
   * CLN-001: modelo do agente do Cline por etapa (`clineModelByStage`). Vence o
   * `agents.byStage[etapa].model` no `modelId` do YAML — permite Claude nas
   * etapas de julgamento NO CLINE enquanto o harness interno (mesmo `byStage`)
   * segue no provedor do `.env` (deepseek). Sem ele, vale o `byStage`.
   */
  clineModelByStage: z.record(z.string(), z.string()).optional(),
  /** Per-stage sampling overrides. */
  stages: z
    .record(
      z.string(),
      z.object({
        maxTokens: z.number().int().positive().optional(),
        temperature: z.number().min(0).max(2).optional(),
      }),
    )
    .optional(),
  /** Which MCP tools each stage is allowed to use, e.g. { design: ["figma.get_design_context"] }. */
  mcpTools: z.record(z.string(), z.array(z.string())).optional(),

  // ── Alocação de agente e modelo por etapa (pirâmide da confiança) ──────────
  // O harness não conhece nomes de modelo: o alvo declara o catálogo.
  agents: z
    .object({
      catalog: z.array(z.string()).optional(),
      byStage: z.record(z.string(), z.any()).optional(),
      byDemand: z.record(z.string(), z.record(z.string(), z.any())).optional(),
      /**
       * Multiplicador de crédito por modelo (ex.: `qwen3-coder-next: 0.05`).
       * Sem isso o harness conta execuções, não custo — e "otimizar" vira
       * opinião. Lido de `kiro-cli chat --list-models`.
       */
      credits: z.record(z.string(), z.number()).optional(),
      /** AUD-010: `agents.routing[]` — persona por área do diff (match regex → agent/model). */
      routing: z.array(z.record(z.string(), z.any())).optional(),
      /** Servidores MCP do `mcp.json` do Kiro liberados em `tools` dos agentes gerados (`@servidor`). */
      mcpServers: z.array(z.string()).optional(),
      /** Por etapa: substitui `mcpServers` naquela etapa (lista vazia = nenhum). */
      mcpServersByStage: z.record(z.string(), z.array(z.string())).optional(),
      /**
       * PHASE-04 (D8, H7): limites globais dos agentes do alvo. Defaults
       * propostos na validação D8: maxDepth 2, maxAgentsPerTrace 24,
       * maxParallel 3 (= HARNESS_FANOUT_MAX), budget opcional.
       */
      limits: z
        .object({
          maxDepth: z.number().int().positive().default(2),
          maxAgentsPerTrace: z.number().int().positive().default(24),
          maxParallel: z.number().int().positive().default(3),
          maxAttemptsPerTask: z.number().int().positive().default(2),
          budget: z
            .object({
              credits: z.number().nonnegative().optional(),
              tokens: z.number().int().nonnegative().optional(),
              wallMs: z.number().int().positive().optional(),
            })
            .optional(),
        })
        .optional(),
      /**
       * CLN-001: modelo/provedor do agente ORQUESTRADOR do Cline. Ausente →
       * herda o do `byStage.plan` (o orquestrador é a etapa de julgamento).
       */
      orchestrator: z
        .object({ model: z.string().optional(), agent: z.string().optional() })
        .optional(),
      /**
       * CLI de agentes do alvo (runtime `cli-agent`): o `--runner cli` executa
       * ESTE comando. Genérico — `cline`, `kiro-cli`, `claude`, `codex`…: nenhum
       * nome de binário vive no código (arquitetura §8, genericidade).
       */
      cli: z
        .object({
          command: z.string().min(1),
          /** template do argv com `{prompt}`, `{cwd}`, `{model}`, `{provider}`. */
          args: z.array(z.string()).optional(),
          timeoutMs: z.number().int().positive().optional(),
          /** como ler a saída: `text` (default) ou `cline-json` (run_result/usage). */
          parser: z.enum(['text', 'cline-json']).optional(),
          env: z.record(z.string(), z.string()).optional(),
        })
        .optional(),
    })
    .optional(),

  // ── Memória de erros (lições aprendidas com prevenção verificável) ────────
  lessons: z
    .object({
      enabled: z.boolean().optional(),
      dir: z.string().optional(),
      index: z.string().optional(),
      maxPerPrompt: z.number().int().positive().optional(),
      maxTokens: z.number().int().positive().optional(),
      promoteAfterOccurrences: z.number().int().positive().optional(),
    })
    .optional(),

  // ── Condições conhecidas da base (o que já falha e NÃO revalidar) ──────────
  // Análogo a `lessons`, mas para condição do ambiente/base: exige prova e
  // prazo (`expira_em`). O store vive em `.harness/memory/baseline/`.
  baseline: z
    .object({
      enabled: z.boolean().optional(),
      dir: z.string().optional(),
      index: z.string().optional(),
      maxTokens: z.number().int().positive().optional(),
      /** Camada inferencial (modelo barato do projeto → candidatos em pending/). */
      debrief: z
        .object({
          enabled: z.boolean().optional(),
          model: z.string().optional(),
          maxTokens: z.number().int().positive().optional(),
          /** `true` = o hook `Stop` chama o debrief automaticamente (1 chamada/auditoria nova). */
          auto: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),

  // ── Knowledge graph (consultado antes de ler arquivos) ────────────────────
  graphify: z
    .object({
      enabled: z.boolean().optional(),
      command: z.string().optional(),
      budgetTokens: z.number().int().positive().optional(),
      timeoutMs: z.number().int().positive().optional(),
      graphFile: z.string().optional(),
      scope: z.record(z.string(), z.string()).optional(),
    })
    .optional(),

  // ── Mapa direcional (conhecimento do alvo injetado antes de ler arquivo) ───
  // `ai ops knowledge build` gera `.harness/knowledge/` a partir do grafo.
  // `maxTokens`/`maxPerPrompt` são o teto do bloco injetado no prompt.
  knowledge: z
    .object({
      enabled: z.boolean().optional(),
      dir: z.string().optional(),
      maxTokens: z.number().int().positive().optional(),
      maxEntries: z.number().int().positive().optional(),
      flowGlobs: z.array(z.string()).optional(),
      sourceGlobs: z.array(z.string()).optional(),
      graphFile: z.string().optional(),
      scope: z.record(z.string(), z.string()).optional(),
    })
    .optional(),

  // ── Guarda-chuva cross-tool (qualquer chat roda sob o harness) ─────────────
  // `ai ops umbrella sync --emit` gera, para cada provedor declarado, o arquivo
  // de regra que aquela ferramenta lê (steering do Kiro, `.clinerules/` do
  // Cline, `.cursor/rules`, `CLAUDE.md`, `copilot-instructions.md`...).
  // O harness é genérico: o alvo escolhe os provedores; nada é fixo no código.
  umbrella: z
    .object({
      enabled: z.boolean().optional(),
      /** Provedores a cobrir (kiro|cline|cursor|claude|copilot|codex|agents). */
      providers: z.array(z.string()).optional(),
      /** Nome do bloco de regra (default: harness-roteamento). */
      fileName: z.string().optional(),
      /** Arquivo universal (default: AGENTS.md na raiz). */
      universalFile: z.string().optional(),
      /** Gera/exige os hooks de sessão por provedor (default true). */
      hooks: z.boolean().optional(),
      /** Agente padrão para provedores que só aplicam hooks a agente nomeado (ex.: Kiro CLI). */
      defaultAgent: z.string().optional(),
      /** Prefixo dos agentes gerados que também recebem os hooks (default `harness-`). */
      agentPrefix: z.string().optional(),
      /** Hooks próprios do alvo (JSON `version: v1`) mesclados no mesmo destino dos hooks do harness. */
      importHooks: z.array(z.string()).optional(),
    })
    .optional(),

  // ── Tipos de demanda (Improvement, User Story, Ticket) ────────────────────
  demands: z
    .object({
      ado: z.record(z.string(), z.any()).optional(),
      types: z.record(z.string(), z.any()).optional(),
      specDir: z.string().optional(),
      naming: z.string().optional(),
    })
    .optional(),

  // ── Workspace multi-repo (raiz) e comandos por repo ───────────────────────
  workspaceRoot: z.string().optional(),
  repos: z.record(z.string(), z.any()).optional(),

  // ── Verificação (prontidão e ponta-a-ponta) ────────────────────────────────
  /**
   * `verification.readiness.command` é o "definition of done" do repositório
   * em UM comando (ex.: `make ready`). Tem precedência sobre `testCommand`.
   */
  verification: z
    .object({
      readiness: z
        .object({
          command: z.string().min(1),
          timeoutMs: z.number().int().positive().optional(),
        })
        .optional(),
      /**
       * Check rápido ao fim da etapa `code` (keep quality left): tipo, lint e teste relacionado
       * SÓ nos arquivos do diff, mais os portões baratos. `{files}` é substituído pela lista.
       * Erro que já existe na base (`KNOWN-BASELINE.md`) não reprova: só erro em arquivo do diff.
       */
      fastCheck: z
        .object({
          enabled: z.boolean().default(false),
          repos: z
            .record(
              z.string(),
              z.object({
                typecheck: z.string().min(1).optional(),
                lint: z.string().min(1).optional(),
                test: z.string().min(1).optional(),
                /** Extensões que contam como código (default: todas do diff). */
                extensions: z.array(z.string().min(1)).optional(),
              }),
            )
            .default({}),
          maxSeconds: z.number().int().positive().default(120),
          /** Portões baratos rodados junto (hoje: `weakened`). */
          gates: z.array(z.enum(['weakened'])).default([]),
        })
        .optional(),
      /**
       * Sensor de documentação quebrada (doc-gardening): caminho ou agente citado em regra que
       * não existe mais reprova. Roda em `ai verify docs` e antes do `ai verify ready`.
       */
      docLinks: z
        .object({
          enabled: z.boolean().default(false),
          scan: z.array(z.string().min(1)).default(['AGENTS.md']),
          ignore: z.array(z.string().min(1)).default([]),
          /** Pasta de agentes: nome de agente citado como `` `nome` `` precisa existir aqui. */
          agentsDir: z.string().optional(),
          /** Prefixos de caminho que não são do workspace (ex.: `~/`, `/tmp/`). */
          ignorePrefixes: z.array(z.string().min(1)).default(['~/', '/tmp/', 'http://', 'https://']),
          /** Outras raízes onde o caminho citado pode existir (repos, o próprio harness). */
          alsoResolveIn: z.array(z.string().min(1)).default([]),
          /** Globs de caminho que um comando CRIA e por isso não precisam existir. */
          ignoreRefs: z.array(z.string().min(1)).default([]),
        })
        .optional(),
      /** Persona de API (L1): o comando que roda os testes de integração do alvo. */
      api: z
        .object({
          command: z.string().min(1),
          timeoutMs: z.number().int().positive().optional(),
        })
        .optional(),
    })
    .optional(),
  /** Ciclo ponta-a-ponta declarado pelo alvo (validado em `engine/e2e/types`). */
  e2e: z
    .object({
      before: z.array(z.string().min(1)).optional(),
      command: z.string().min(1).optional(),
      after: z.array(z.string().min(1)).optional(),
      journey: z.record(z.string(), z.string().min(1)).optional(),
      timeoutMs: z.number().int().positive().optional(),
      evidenceDir: z.string().optional(),
      digest: z.string().optional(),
      logs: z
        .array(z.object({ name: z.string().min(1), command: z.string().min(1) }))
        .optional(),
      allowlist: z.array(z.object({ status: z.number().int(), path: z.string().optional() })).optional(),
    })
    .optional(),
  /** Onde os registros de rework vivem (lido pelo fluxo de correção). */
  rework: z
    .object({
      dir: z.string().min(1),
      indice: z.string().optional(),
      template: z.string().optional(),
      regra: z.string().optional(),
    })
    .optional(),
  /**
   * `ai verify audit`: o ciclo de auditoria declarado pelo alvo.
   * O schema vive em `audit/AuditContract` (`.strict()`): campo desconhecido
   * é erro, porque ali costuma estar um gate que o alvo acredita ter declarado.
   */
  audit: AuditContractSchema.optional(),
  /**
   * MON-009: política de fluxo do chat (`off` default | `warn` | `block`).
   * O harness avisa/recusa quando o chat sai do combinado. Ver `hooks/FlowPolicy`.
   */
  flow: FlowConfigSchema,
});

export type LocalContextConfig = z.infer<typeof LocalConfigSchema>;

export interface LocalContext {
  /** Path of the .harness directory, if it exists. */
  dir: string | null;
  config: LocalContextConfig;
  /** Contents of instructions.md (or styleGuide target), if present. */
  instructions: string;
}

const CONFIG_CANDIDATES = ['context.json', 'context.jsonc', '.harnessai', '.harnessrc'];

export class LocalContextLoader {
  private static cache = new Map<string, LocalContext>();

  /** Load (and cache) the local context for a given repo root. */
  static load(cwd: string): LocalContext {
    const cached = LocalContextLoader.cache.get(cwd);
    if (cached) return cached;

    const dir = path.join(cwd, '.harness');
    const hasDir = fs.existsSync(dir) && fs.statSync(dir).isDirectory();

    let config: LocalContextConfig = {};
    if (hasDir) {
      config = LocalContextLoader.readConfig(dir);
    }

    const instructions = hasDir ? LocalContextLoader.readInstructions(dir, config) : '';

    const ctx: LocalContext = { dir: hasDir ? dir : null, config, instructions };
    LocalContextLoader.cache.set(cwd, ctx);

    if (hasDir) {
      log.debug(
        `LocalContext: .harness encontrado (provider=${config.provider ?? '-'}, instructions=${instructions.length} chars).`,
      );
    }
    return ctx;
  }

  private static readConfig(dir: string): LocalContextConfig {
    for (const name of CONFIG_CANDIDATES) {
      const fp = path.join(dir, name);
      if (!fs.existsSync(fp)) continue;
      try {
        const raw = fs.readFileSync(fp, 'utf8');
        const cleaned = stripJsonComments(raw);
        const parsed = JSON.parse(cleaned);
        const result = LocalConfigSchema.safeParse(parsed);
        if (!result.success) {
          // O bloco `audit` é validado à parte para dar erro apontado: um campo
          // desconhecido ali derrubaria o contrato inteiro e o alvo perderia
          // provider, repos e verification por causa de uma chave a mais.
          const doAudit = validateAuditContract((parsed as { audit?: unknown }).audit);
          if (!doAudit.ok) {
            for (const erro of doAudit.errors) log.err(`LocalContext: ${name} → ${erro}`);
          }
          const outras = result.error.issues
            .filter((i) => !i.path.includes('audit'))
            .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`);
          for (const erro of outras) log.warn(`LocalContext: ${name} inválido (${erro}); ignorando campos.`);
          // Contrato com erro no `audit` NÃO é aplicado pela metade: sem o bloco,
          // a auditoria dirá que o alvo não declarou — o que é verdade.
          return parsed as LocalContextConfig;
        }
        return result.data;
      } catch (err) {
        log.warn(`LocalContext: falha ao ler ${name}: ${(err as Error).message}`);
      }
    }
    return {};
  }

  private static readInstructions(dir: string, config: LocalContextConfig): string {
    const target = config.styleGuide
      ? path.resolve(dir, config.styleGuide)
      : path.join(dir, 'instructions.md');
    try {
      if (fs.existsSync(target)) return fs.readFileSync(target, 'utf8').trim();
    } catch (err) {
      log.warn(`LocalContext: falha ao ler instructions: ${(err as Error).message}`);
    }

    // Fallback cross-tool: `AGENTS.md` na raiz do repositório é o padrão que
    // Cline, Codex e Claude leem. Uma regra, um arquivo — o harness não duplica.
    try {
      const agents = path.join(dir, '..', 'AGENTS.md');
      if (fs.existsSync(agents)) {
        log.debug('LocalContext: usando AGENTS.md como instruções.');
        return fs.readFileSync(agents, 'utf8').trim();
      }
    } catch (err) {
      log.warn(`LocalContext: falha ao ler AGENTS.md: ${(err as Error).message}`);
    }

    return '';
  }
}

/** Strip // and /* *\/ comments so `.jsonc` / `.harnessrc` parse as JSON. */
function stripJsonComments(input: string): string {
  let out = '';
  let inString = false;
  let inLine = false;
  let inBlock = false;

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    const next = input[i + 1];

    if (inLine) {
      if (c === '\n') {
        inLine = false;
        out += c;
      }
      continue;
    }
    if (inBlock) {
      if (c === '*' && next === '/') {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inString) {
      out += c;
      if (c === '"' && input[i - 1] !== '\\') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === '/' && next === '/') {
      inLine = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      inBlock = true;
      i++;
      continue;
    }
    out += c;
  }
  return out;
}

/** Provider override parsed from the local context, if any. */
export function localProvider(ctx: LocalContext): ProviderSelection | undefined {
  return ctx.config.provider;
}

/**
 * Filtra um guia de estilo (markdown) pelas seções relevantes ao objetivo.
 *
 * MOTIVAÇÃO (medido): o `AGENTS.md` do alvo ia inteiro no prompt (8.687 de
 * 12.267 chars = 71%) em TODA etapa. O guia tem tabelas de comando, mapas de
 * pasta e regras que só interessam a uma tarefa específica. Aqui mantemos:
 *   - o preâmbulo (antes do 1º `##`), que costuma ter as regras gerais;
 *   - seções cujo título OU corpo cite termo do objetivo (token >= 4);
 *   - seções sempre-verdade (regra, idioma, nome, princípio, precedência, gate).
 *
 * Se NADA for filtrado (objetivo genérico demais), devolve o texto inteiro:
 * nunca é pior que o comportamento anterior — só é menor quando dá para ser.
 */
export function filterRelevantSections(guia: string, objetivo: string): string {
  if (!guia) return '';
  const alvo = normalizar(objetivo);
  if (!alvo) return guia;

  const secoes = dividirSecoes(guia);
  if (secoes.length <= 1) return guia;

  const termos = new Set(tokenizar(objetivo));
  const sempre = /regra|idioma|nome|princ|preced|gate|arquitet|contrato|n[aã]o[- ]objetivo/i;

  const mantidas = secoes.filter((s, i) => {
    if (i === 0) return true; // preâmbulo
    if (sempre.test(s.titulo)) return true;
    // Seção dominada por TABELA é navegação (mapa de pasta, tabela de
    // comando), não regra — carrega no prompt custando ~3k chars sem decidir.
    // Exceção: título de regra (já coberto pelo `sempre` acima).
    if (ehNavegacao(s)) return false;
    const texto = normalizar(`${s.titulo} ${s.corpo}`);
    for (const t of termos) if (texto.includes(t)) return true;
    return false;
  });

  // Nada relevante identificado: devolve o guia inteiro (comportamento antigo).
  if (mantidas.length === 1) return guia;

  return mantidas.map((s) => s.raw).join('\n').trim();
}

/** Seção com >= 25% das linhas em tabela markdown = navegação (não regra). */
function ehNavegacao(s: SecaoMd): boolean {
  const linhas = s.raw.split('\n').filter((l) => l.trim().length > 0);
  if (linhas.length < 6) return false;
  const tabela = linhas.filter((l) => /^\s*\|/.test(l)).length;
  return tabela / linhas.length >= 0.25;
}

interface SecaoMd {
  titulo: string;
  corpo: string;
  raw: string;
}

function dividirSecoes(guia: string): SecaoMd[] {
  const linhas = guia.split('\n');
  const out: SecaoMd[] = [];
  let atual: { titulo: string; corpo: string[]; raw: string[] } = { titulo: '', corpo: [], raw: [] };

  for (const linha of linhas) {
    const m = /^##\s+(.+)$/.exec(linha);
    if (m) {
      out.push({ titulo: atual.titulo, corpo: atual.corpo.join('\n'), raw: atual.raw.join('\n') });
      atual = { titulo: m[1] ?? '', corpo: [], raw: [linha] };
    } else {
      atual.corpo.push(linha);
      atual.raw.push(linha);
    }
  }
  out.push({ titulo: atual.titulo, corpo: atual.corpo.join('\n'), raw: atual.raw.join('\n') });
  return out;
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenizar(texto: string): string[] {
  return [
    ...new Set(
      normalizar(texto)
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4),
    ),
  ];
}
