/**
 * PHASE-06 U5 — `ModelRouter`: roteia modelo/provedor por tarefa.
 *
 * Regras preservadas (spec 3.4/3.6):
 *   - etapa de julgamento nunca desce para `fast` (MR-01);
 *   - lição incompleta impede `fast` em `code` (MR-04);
 *   - `model_not_found` usa a reserva; `auth` NÃO troca (MR-02);
 *   - provedor por tarefa (fake A / fake B) quando declarado (MR-03).
 */
import type { StageName } from '../context/stages.js';
import type { AgentAllocator, Allocation } from '../context/AgentAllocator.js';
import type { StageName as StageNameType } from '../context/stages.js';

export interface RouteRequest {
  taskId: string;
  /** etapa do agente (code/review/plan...). */
  stage: StageNameType;
  /** tipo de demanda (KiroDemandType) — porDemand do alvo. */
  demand?: string;
  /** provedor declarado pelo alvo para a tarefa (ex.: openai|claude|kiro). */
  provider?: string;
  /** modelo declarado para a tarefa (sobrepõe a etapa). */
  model?: string;
  /** lições incompletas (lição sem prevenção) — trava a economia. */
  incompleteLessons?: number;
  /** orçamento restante (tokens/credits) — baixo não muda a trava. */
  budgetRemaining?: { tokens?: number; credits?: number };
}

export interface RouteResult {
  provider?: string;
  model?: string;
  /** tier (strong|balanced|fast) — a trava de julgamento/lição atua aqui. */
  tier?: string;
  effort?: string;
  fallbacks: string[];
  /** como foi decidido (para o relatório). */
  source: string;
  adjusted?: string;
}

export type ModelErrorClass = 'model_not_found' | 'auth' | 'billing' | 'rate_limit' | 'transient' | 'server' | 'fatal';

/** A troca de modelo segue a classe do `RetryPolicy` (não substring). */
export function shouldSwitchModel(errorClass: ModelErrorClass): boolean {
  // só `model_not_found` troca de modelo; `auth`/`billing` NÃO trocam (MR-02)
  return errorClass === 'model_not_found';
}

export class ModelRouter {
  constructor(private readonly allocator: AgentAllocator) {}

  /** Roteia `task` para modelo/provedor respeitando as travas. */
  route(req: RouteRequest): RouteResult {
    const allocation: Allocation = this.allocator.allocate(req.stage as StageName, req.demand as never, {
      override: req.model ? { model: req.model } : undefined,
      incompleteLessons: req.incompleteLessons,
    });
    return {
      ...(req.provider ? { provider: req.provider } : {}),
      model: allocation.model,
      tier: allocation.tier,
      effort: allocation.effort,
      fallbacks: [],
      source: allocation.source,
      ...(allocation.adjusted ? { adjusted: allocation.adjusted } : {}),
    };
  }
}
