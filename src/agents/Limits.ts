/**
 * PHASE-04 (H7) — leitura dos limites globais de `agents.limits` do contrato
 * do alvo, com os defaults propostos na validação D8 (maxDepth 2, maxParallel 3,
 * maxAgentsPerTrace 24, maxAttemptsPerTask 2). Os limites vêm SÓ do contrato.
 */
import type { Budget } from './AgentSpec.js';

export interface AgentsLimits {
  maxDepth: number;
  maxAgentsPerTrace: number;
  maxParallel: number;
  maxAttemptsPerTask: number;
  budget?: { credits?: number; tokens?: number; wallMs?: number };
}

export const DEFAULT_AGENTS_LIMITS: AgentsLimits = {
  maxDepth: 2,
  maxAgentsPerTrace: 24,
  maxParallel: 3,
  maxAttemptsPerTask: 2,
};

/** Lê `agents.limits` do config (defaults D8 quando ausente). */
export function limitsOf(config: { agents?: { limits?: Partial<AgentsLimits> } }): AgentsLimits {
  const l = config.agents?.limits ?? {};
  return {
    maxDepth: l.maxDepth ?? DEFAULT_AGENTS_LIMITS.maxDepth,
    maxAgentsPerTrace: l.maxAgentsPerTrace ?? DEFAULT_AGENTS_LIMITS.maxAgentsPerTrace,
    maxParallel: l.maxParallel ?? DEFAULT_AGENTS_LIMITS.maxParallel,
    maxAttemptsPerTask: l.maxAttemptsPerTask ?? DEFAULT_AGENTS_LIMITS.maxAttemptsPerTask,
    ...(l.budget ? { budget: l.budget } : {}),
  };
}

/** Budget padrão a partir dos limites (para o grant do `AgentManager`). */
export function budgetOf(limits: AgentsLimits): Budget {
  return {
    ...(limits.budget?.credits !== undefined ? { credits: limits.budget.credits } : {}),
    ...(limits.budget?.tokens !== undefined ? { tokens: limits.budget.tokens } : {}),
    wallMs: limits.budget?.wallMs ?? 3_600_000,
    maxAgents: limits.maxAgentsPerTrace,
    maxParallel: limits.maxParallel,
    maxAttemptsPerTask: limits.maxAttemptsPerTask,
  };
}
