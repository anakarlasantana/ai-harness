/**
 * PHASE-04 U2 — `BudgetGuard`: o orçamento de uma execução/agente (spec 3.4).
 *
 * Quando o orçamento (créditos, tokens ou tempo) esgota, a execução PARA antes
 * da próxima chamada ao provedor (BUD-01 / SUP-12). O gasto é registrado.
 * O orçamento não vem de variável de ambiente — vem da concessão (`AgentGrant`).
 */
import type { Budget } from '../agents/AgentSpec.js';

export interface BudgetUsage {
  credits: number;
  tokens: number;
  wallMs: number;
}

export class BudgetGuard {
  private used: BudgetUsage = { credits: 0, tokens: 0, wallMs: 0 };

  constructor(
    private readonly budget: Budget,
    private readonly startedAt = Date.now(),
  ) {}

  /** Acumula o uso da chamada (usage do provedor + créditos declarados). */
  record(delta: { credits?: number; tokens?: number }): void {
    if (delta.credits) this.used.credits += delta.credits;
    if (delta.tokens) this.used.tokens += delta.tokens;
    this.used.wallMs = Date.now() - this.startedAt;
  }

  get usage(): BudgetUsage {
    return { ...this.used, wallMs: Date.now() - this.startedAt };
  }

  /** O orçamento já esgotou (antes da próxima chamada ao provedor)? */
  exhausted(): { exhausted: boolean; reason?: 'credits' | 'tokens' | 'wall'; } {
    const wall = Date.now() - this.startedAt;
    if (this.budget.credits !== undefined && this.used.credits >= this.budget.credits) return { exhausted: true, reason: 'credits' };
    if (this.budget.tokens !== undefined && this.used.tokens >= this.budget.tokens) return { exhausted: true, reason: 'tokens' };
    if (this.budget.wallMs !== undefined && wall >= this.budget.wallMs) return { exhausted: true, reason: 'wall' };
    return { exhausted: false };
  }

  /** Quantos agentes ainda cabem (DEL-03: maxAgents). */
  canSpawn(currentAgents: number): boolean {
    return currentAgents < this.budget.maxAgents;
  }
}
