import type { AppEnv, ProviderKind } from '../config/env.js';
import { resolveEndpoint, resolveModelFallbacks, resolveProviderKind } from '../providers/EndpointResolver.js';
import { qualifyModel } from '../providers/model-slug.js';
import type { LocalContextConfig } from './LocalContextLoader.js';
import { AgentAllocator, type AgentsConfig, type Allocation } from './AgentAllocator.js';
import { ModelRouter } from '../agents/ModelRouter.js';

/**
 * Resolution of per-stage configuration (model + provider + sampling).
 *
 * Precedence (highest first):
 *   1. CLI flag (--model / --provider)
 *   2. `.harness/context.json : agents.byDemand[tipo][stage]`
 *   3. `.harness/context.json : agents.byStage[stage]`   ← a tabela de custo
 *   4. `.harness/context.json : models[stage]`
 *   5. `.harness/context.json : defaultModel`
 *   6. env (.env) : HARNESS_MODEL / CLAUDE_MODEL / OPENAI_MODEL
 *   7. provider default
 *
 * POR QUE `agents.byStage` VEM ANTES DE `models`: antes desta ordem, o harness
 * lia só `models[stage]`. Num alvo que declara a tabela fina em `agents.byStage`
 * e **não** declara `models` (o caso do IN), tudo caía no `defaultModel` — a
 * tabela de custo era decorativa e o crédito vazava por igual em toda etapa.
 *
 * Names in `.harness/context.json` stay PLAIN (`qwen3-32b`, not
 * `qwen/qwen3-32b`) so one repo can swap endpoints via `.env` alone; the
 * qualification for the active endpoint happens here, at call time.
 */
export function resolveStageModel(
  stage: string,
  local: LocalContextConfig,
  env: AppEnv,
  cliModel?: string,
  /** AUD-009: tipo de demanda (Ticket/Incident/...) para `agents.byDemand`. */
  demand?: string,
): string | undefined {
  const resolved = resolveEndpoint(env);
  const slug = resolved.slug;

  // 2/3. Alocação declarada (byDemand > byStage), com as travas de qualidade.
  const alocado = allocatedForStage(stage, local, demand);
  const daTabela = cliModel ? undefined : alocado.model;

  const raw =
    cliModel ??
    daTabela ??
    local.models?.[stage] ??
    local.defaultModel ??
    resolved.profile.defaultModel;

  if (!raw) return undefined;

  // Claude/Kiro speak their own naming; only OpenAI-compatible endpoints need
  // vendor qualification.
  if (resolved.profile.kind !== 'openai') return raw;

  return qualifyModel(raw, slug);
}

/**
 * Alocação resolvida de uma etapa (modelo + effort), respeitando a tabela do
 * alvo e as travas do `AgentAllocator` (julgamento nunca desce; lição
 * incompleta bloqueia `fast` no `code`).
 *
 * Exportada porque `resolveStageEffort` e o relatório de custo precisam da
 * MESMA decisão — duas fontes divergiriam em silêncio.
 */
export function allocatedForStage(
  stage: string,
  local: LocalContextConfig,
  options: { demand?: Parameters<AgentAllocator['allocate']>[1]; incompleteLessons?: number } | string = {},
): Allocation {
  // AUD-009: aceita o tipo de demanda como string (atalho) ou o objeto de opções.
  const opts = typeof options === 'string' ? { demand: options as never } : options;
  const allocator = new AgentAllocator(
    (local.agents ?? {}) as AgentsConfig,
    (local.models ?? {}) as Record<string, string>,
    local.defaultModel,
  );
  // PHASE-06 U5: o ModelRouter é a fonte única da rota (mesma decisão do antigo
  // `allocator.allocate`); a alocação volta de `route(...)` para o mesmo tipo.
  const rota = new ModelRouter(allocator).route({
    taskId: stage,
    stage: stage as Parameters<AgentAllocator['allocate']>[0],
    ...(opts.demand !== undefined ? { demand: String(opts.demand) } : {}),
    ...(opts.incompleteLessons !== undefined ? { incompleteLessons: opts.incompleteLessons } : {}),
  });
  return {
    stage: stage as Parameters<AgentAllocator['allocate']>[0],
    model: rota.model,
    tier: (rota.tier ?? 'balanced') as unknown as Allocation['tier'],
    effort: (rota.effort ?? 'medium') as unknown as Allocation['effort'],
    source: rota.source,
    ...(rota.adjusted ? { adjusted: rota.adjusted } : {}),
  } as unknown as Allocation;
}

/**
 * Especialistas do fan-out da etapa (com modelo próprio), resolvidos pelo
 * MESMO allocator que resolve o primário — uma fonte só.
 */
export function resolveStageSpecialists(
  stage: string,
  local: LocalContextConfig,
  primaryModel?: string,
  options: { demand?: Parameters<AgentAllocator['allocate']>[1]; incompleteLessons?: number } = {},
): Allocation[] {
  const allocator = new AgentAllocator(
    (local.agents ?? {}) as AgentsConfig,
    (local.models ?? {}) as Record<string, string>,
    local.defaultModel,
  );
  return allocator.resolveSpecialists(
    stage as Parameters<AgentAllocator['allocate']>[0],
    options.demand,
    primaryModel,
    { incompleteLessons: options.incompleteLessons },
  );
}

/**
 * Esforço de raciocínio da etapa — o segundo maior vetor de custo depois do
 * modelo. `KiroProvider` repassa como `--effort`; sem isto, o effort declarado
 * em `agents.byStage` nunca chegava à CLI.
 */
export function resolveStageEffort(
  stage: string,
  local: LocalContextConfig,
  options: { demand?: Parameters<AgentAllocator['allocate']>[1]; incompleteLessons?: number } | string = {},
): string | undefined {
  return allocatedForStage(stage, local, options).effort;
}


/** Reserve models (qualified) configured for this app via HARNESS_MODEL_FALLBACKS. */
export function resolveStageModelFallbacks(env: AppEnv): string[] {
  const resolved = resolveEndpoint(env);
  if (resolved.profile.kind !== 'openai') return [];
  return resolveModelFallbacks(env, resolved.slug);
}


/** Resolve the provider kind for a stage (flag > local > env > auto). */
export function resolveStageProvider(
  stage: string,
  local: LocalContextConfig,
  env: AppEnv,
  cliProvider?: ProviderKind,
): ProviderKind {
  if (cliProvider) return cliProvider;

  const perStage = local.providerByStage?.[stage];
  if (perStage && perStage !== 'auto') return perStage;

  if (local.provider && local.provider !== 'auto') return local.provider;

  return resolveProviderKind(env);
}

/** Resolve sampling overrides for a stage. */
export function resolveStageTuning(
  stage: string,
  local: LocalContextConfig,
): { maxTokens?: number; temperature?: number } {
  const t = local.stages?.[stage];
  if (!t) return {};
  return {
    ...(t.maxTokens !== undefined ? { maxTokens: t.maxTokens } : {}),
    ...(t.temperature !== undefined ? { temperature: t.temperature } : {}),
  };
}

/** Resolve the MCP tool whitelist for a stage (undefined = all available). */
export function resolveStageMcpTools(
  stage: string,
  local: LocalContextConfig,
): string[] | undefined {
  return local.mcpTools?.[stage];
}
