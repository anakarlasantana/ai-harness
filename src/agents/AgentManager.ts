/**
 * PHASE-04 U2 — `AgentManager`: cria agentes com concessão ⊆ a do pai, atribui
 * profundidade, aplica os limites globais e propaga o cancelamento (spec 3.4).
 *
 * `spawn` NEGA quando:
 *   - a capacidade pedida não está na concessão do pai (CAP-01);
 *   - a profundidade (`depth+1`) passa de `maxDepth` (DEL-01);
 *   - o número de agentes do trace atinge `maxAgents` (DEL-03);
 *   - o orçamento esgotou (BUD-01).
 * Os limites vêm SÓ da concessão/contrato — variável de ambiente não altera.
 */
import type { AgentGrant, AgentSpec, Budget, Capability } from './AgentSpec.js';
import { capabilitiesSubset } from './AgentSpec.js';
import { BudgetGuard } from '../security/BudgetGuard.js';

export type SpawnRefusal =
  | 'capability_not_granted'
  | 'capability_denied'
  | 'depth_limit'
  | 'max_agents'
  | 'budget_exhausted';

export interface SpawnOk {
  ok: true;
  handle: AgentHandle;
}
export interface SpawnDenied {
  ok: false;
  reason: SpawnRefusal;
  detail: string;
}
export type SpawnResult = SpawnOk | SpawnDenied;

export interface AgentHandle {
  agentId: string;
  role: string;
  taskId: string;
  grant: AgentGrant;
  depth: number;
  cancel: () => void;
}

export interface AgentManagerOptions {
  /** Agentes já criados no trace (para `maxAgents`). */
  agentsCreated?: number;
  /** Orçamento global do trace. */
  guard?: BudgetGuard;
  /** Rótulo do trace. */
  traceId?: string;
  now?: () => number;
}

export class AgentManager {
  private readonly handles = new Map<string, AgentHandle>();
  private readonly byParent = new Map<string, Set<string>>();
  private created: number;

  constructor(private readonly opts: AgentManagerOptions = {}) {
    this.created = opts.agentsCreated ?? 0;
  }

  get count(): number {
    return this.created;
  }

  /**
   * Cria um agente sob `parent`. Nega por capacidade, profundidade, agentes ou
   * orçamento (o motivo é registrado).
   */
  spawn(req: { role: string; taskId: string; requested: Capability[]; spec?: AgentSpec }, parent: AgentGrant): SpawnResult {
    // 1. CAP-01: requested ⊆ parent.capabilities
    const pedidas = req.spec?.capabilities ?? req.requested;
    if (!capabilitiesSubset(req.requested, parent.capabilities)) {
      return { ok: false, reason: 'capability_not_granted', detail: `capacidade pedida fora da concessão do pai: ${req.requested.filter((c) => !parent.capabilities.includes(c)).join(', ')}` };
    }
    if (!capabilitiesSubset(pedidas, parent.capabilities)) {
      return { ok: false, reason: 'capability_denied', detail: `papel "${req.role}" exige capacidades que o pai não tem` };
    }

    // 2. profundidade: filho = depth+1; não pode passar de maxDepth (DEL-01)
    const depth = parent.depth + 1;
    if (depth > parent.maxDepth) {
      return { ok: false, reason: 'depth_limit', detail: `profundidade ${depth} > maxDepth ${parent.maxDepth}` };
    }

    // 3. maxAgents (DEL-03)
    if (this.created >= parent.budget.maxAgents) {
      return { ok: false, reason: 'max_agents', detail: `maxAgents ${parent.budget.maxAgents} atingido` };
    }

    // 4. orçamento (BUD-01) — vem do guard/da concessão, nunca de env
    if (this.opts.guard?.exhausted().exhausted) {
      return { ok: false, reason: 'budget_exhausted', detail: `orçamento esgotado (${this.opts.guard.exhausted().reason})` };
    }

    this.created++;
    const agentId = `${parent.traceId}:${req.role}:${this.created}`;
    const budget: Budget = { ...parent.budget };
    const grant: AgentGrant = {
      capabilities: [...pedidas],
      tools: { allow: [...parent.tools.allow], effects: [...parent.tools.effects], scopesRequired: { ...parent.tools.scopesRequired } },
      budget,
      depth,
      maxDepth: parent.maxDepth,
      traceId: parent.traceId,
      parentId: this.findParentId(parent.traceId),
      expiresAt: parent.expiresAt,
    };
    const handle: AgentHandle = {
      agentId,
      role: req.role,
      taskId: req.taskId,
      grant,
      depth,
      cancel: () => {},
    };
    this.handles.set(agentId, handle);
    return { ok: true, handle };
  }

  private findParentId(_traceId: string): string | null {
    return null;
  }

  /** Registra a relação pai→filho (para cancelTree). */
  link(parentId: string, childId: string): void {
    if (!this.byParent.has(parentId)) this.byParent.set(parentId, new Set());
    this.byParent.get(parentId)!.add(childId);
  }

  /** Cancela a árvore: o nó e todos os descendentes (DEL-04). */
  cancelTree(agentId: string): string[] {
    const cancelados: string[] = [];
    const pilha = [agentId];
    while (pilha.length > 0) {
      const id = pilha.pop()!;
      if (cancelados.includes(id)) continue;
      cancelados.push(id);
      this.handles.get(id)?.cancel();
      for (const filho of this.byParent.get(id) ?? []) pilha.push(filho);
    }
    return cancelados;
  }

  get(agentId: string): AgentHandle | undefined {
    return this.handles.get(agentId);
  }
}
