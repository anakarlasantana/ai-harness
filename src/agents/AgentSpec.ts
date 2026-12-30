/**
 * PHASE-04 U1 — `AgentSpec` e a concessão do agente (spec 3.4).
 *
 * O `AgentSpec` diz O QUE um papel é (capacidades, tier de custo, iterações,
 * schema de saída). O `AgentGrant` é o que o `AgentManager` atribui a cada
 * instância — a concessão do filho é SEMPRE ⊆ a do pai (critério 1).
 */

/** Capacidade declarada de um papel. */
export type Capability =
  | 'read:repo'
  | 'write:scope'
  | 'delegate'
  | `tool:${string}`
  | `exec:${string}`;

/** Tier de custo padrão do papel (o catálogo de modelos é do alvo). */
export type CostTier = 'cheap' | 'standard' | 'reasoning';

export interface AgentSpec {
  role: string;
  capabilities: Capability[];
  defaultTier: CostTier;
  maxIterations: number;
  outputSchema: 'TaskResult';
  /** Caminho do prompt/agent JSON relativo a `templates/kiro-v5`. */
  promptPath: string;
}

export interface Budget {
  credits?: number;
  tokens?: number;
  wallMs: number;
  maxAgents: number;
  maxParallel: number;
  maxAttemptsPerTask: number;
}

export interface AgentGrant {
  capabilities: Capability[];
  tools: { allow: string[]; effects: string[]; scopesRequired: Record<string, string | null> };
  budget: Budget;
  depth: number;
  maxDepth: number;
  traceId: string;
  parentId: string | null;
  expiresAt: string;
}

/** O conjunto `requested` está contido em `parent` (critério 1, CAP-01). */
export function capabilitiesSubset(requested: Capability[], parent: Capability[]): boolean {
  return requested.every((c) => parent.includes(c));
}
