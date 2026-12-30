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


/**
 * PHASE-06 U6 (BUD-02) — `SharedBudgetPool`: o orçamento do TRACE compartilhado
 * por vários agentes em paralelo. A soma do uso de todos não ultrapassa o
 * orçamento do trace; cada guard filho consulta/registra no pool.
 */
export class SharedBudgetPool {
  private total: BudgetUsage = { credits: 0, tokens: 0, wallMs: 0 };

  constructor(private readonly budget: Budget, private readonly startedAt = Date.now()) {}

  /** Tenta reservar o uso: se a soma passaria do orçamento, recusa e registra. */
  tryRecord(delta: { credits?: number; tokens?: number }): { ok: boolean; reason?: 'credits' | 'tokens' } {
    const credits = this.total.credits + (delta.credits ?? 0);
    const tokens = this.total.tokens + (delta.tokens ?? 0);
    if (this.budget.credits !== undefined && credits > this.budget.credits) {
      return { ok: false, reason: 'credits' };
    }
    if (this.budget.tokens !== undefined && tokens > this.budget.tokens) {
      return { ok: false, reason: 'tokens' };
    }
    this.total.credits = credits;
    this.total.tokens = tokens;
    this.total.wallMs = Date.now() - this.startedAt;
    return { ok: true };
  }

  get usage(): BudgetUsage {
    return { ...this.total, wallMs: Date.now() - this.startedAt };
  }

  exhausted(): { exhausted: boolean; reason?: 'credits' | 'tokens' | 'wall' } {
    const wall = Date.now() - this.startedAt;
    if (this.budget.credits !== undefined && this.total.credits >= this.budget.credits) return { exhausted: true, reason: 'credits' };
    if (this.budget.tokens !== undefined && this.total.tokens >= this.budget.tokens) return { exhausted: true, reason: 'tokens' };
    if (this.budget.wallMs !== undefined && wall >= this.budget.wallMs) return { exhausted: true, reason: 'wall' };
    return { exhausted: false };
  }
}

/** Um guard filho preso a um `SharedBudgetPool` (BUD-02: soma ≤ orçamento do trace). */
export class PooledBudgetGuard {
  constructor(private readonly pool: SharedBudgetPool) {}

  tryRecord(delta: { credits?: number; tokens?: number }): { ok: boolean; reason?: 'credits' | 'tokens' } {
    return this.pool.tryRecord(delta);
  }

  exhausted(): { exhausted: boolean; reason?: 'credits' | 'tokens' | 'wall' } {
    return this.pool.exhausted();
  }
}
