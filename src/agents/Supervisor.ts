/**
 * PHASE-04 U6 — `Supervisor`: um LLM de JULGAMENTO (sem `shell`, sem escrita)
 * que propõe tarefas, delega, acompanha, replaneja e consolida (spec 3.4).
 *
 * As ferramentas de CONTROLE do Supervisor são nativas do `ToolExecutor`
 * (efeito `interact` interno):
 *   - `plan.propose(tasks)` — validado pelo `TaskGraph` (sem ciclo, escopo dentro
 *     dos repositórios do alvo, verificador declarado, covers ⊆ critérios da spec);
 *   - `agent.spawn(role, taskId)` — via `AgentManager` (concessão ⊆ pai);
 *   - `task.update(id, state, evidenceRefs)` — `done` só pelo `VerificationEngine`;
 *   - `task.cancel` / `task.retry`;
 *   - `human.request(kind, payload)` — abre pendência e pausa (`awaiting_human`).
 *
 * Replanejamento: com tarefa `blocked`, o Supervisor recebe o motivo e propõe uma
 * divisão; `done` não é refeito; limite `maxReplans` por trace (REP-01).
 */
import { TaskGraph, type TaskNode, type VerifierSpec } from '../runtime/TaskGraph.js';
import type { AgentGrant, Capability } from './AgentSpec.js';
import { AgentManager } from './AgentManager.js';

export interface ProposedTask {
  id: string;
  goal: string;
  dependsOn?: string[];
  scope: string[];
  boundary?: 'produto' | 'teste' | '?';
  covers?: string[];
  verifier?: VerifierSpec;
  maxAttempts?: number;
}

export interface ProposeResult {
  ok: boolean;
  reason?: string;
  added?: string[];
}

export interface SupervisorOptions {
  /** Raiz do trace (concessão do Supervisor: sem write, sem exec). */
  grant: AgentGrant;
  manager: AgentManager;
  /** Critérios da spec (para validar `covers ⊆`). */
  criteria?: string[];
  /** Repositórios do alvo (para validar escopo). */
  repos?: string[];
  /** Limite de replanejamentos por trace (REP-01). */
  maxReplans?: number;
}

export class Supervisor {
  private replans = 0;

  constructor(private readonly opts: SupervisorOptions) {}

  /** O Supervisor NÃO tem write/exec/shell (spec 3.4). */
  static controlCapabilities(): Capability[] {
    return ['read:repo', 'tool:plan.propose', 'tool:agent.spawn', 'tool:task.update', 'tool:task.cancel', 'tool:task.retry', 'tool:human.request', 'tool:tools.search'];
  }

  /** `plan.propose(tasks)` — validado pelo `TaskGraph` e pelo alvo. */
  proposePlan(graph: TaskGraph, tasks: ProposedTask[]): ProposeResult {
    const erros: string[] = [];
    const criteria = new Set(this.opts.criteria ?? []);
    const repos = new Set(this.opts.repos ?? []);

    for (const t of tasks) {
      if (t.verifier === undefined) erros.push(`${t.id}: verificador não declarado`);
      if (t.scope.length === 0) erros.push(`${t.id}: escopo vazio`);
      if (repos.size > 0 && t.scope.some((s) => !repos.has(s.split('/')[0] ?? s))) {
        erros.push(`${t.id}: escopo fora dos repositórios do alvo`);
      }
      if (criteria.size > 0 && (t.covers ?? []).some((c) => !criteria.has(c))) {
        erros.push(`${t.id}: covers fora dos critérios da spec`);
      }
    }
    if (erros.length > 0) return { ok: false, reason: erros.join('; ') };

    const added: string[] = [];
    for (const t of tasks) {
      if (graph.get(t.id)) { erros.push(`${t.id}: já existe no grafo`); continue; }
      const node: TaskNode = {
        id: t.id,
        goal: t.goal,
        dependsOn: t.dependsOn ?? [],
        scope: t.scope,
        boundary: t.boundary ?? 'produto',
        covers: t.covers ?? [],
        repos: [...new Set(t.scope.map((s) => s.split('/')[0] ?? s))],
        verifier: t.verifier!,
        maxAttempts: t.maxAttempts ?? 2,
        state: 'pending',
        attempts: 0,
        evidence: [],
        updatedAt: new Date().toISOString(),
      };
      graph.add(node);
      added.push(t.id);
    }
    return { ok: true, added };
  }

  /** `agent.spawn(role, taskId)` via AgentManager (concessão ⊆ pai). */
  spawn(role: string, taskId: string, requested: Capability[]) {
    return this.opts.manager.spawn({ role, taskId, requested }, this.opts.grant);
  }

  /** Replanejamento com tarefa `blocked`; `done` não é refeito; limite `maxReplans`. */
  replan(graph: TaskGraph, proposta: ProposedTask[]): ProposeResult {
    const maxReplans = this.opts.maxReplans ?? 2;
    if (this.replans >= maxReplans) {
      return { ok: false, reason: `replan_limit (${maxReplans})` };
    }
    const bloqueadas = graph.all().filter((t) => t.state === 'blocked').map((t) => t.id);
    if (bloqueadas.length === 0) return { ok: false, reason: 'sem tarefa blocked para replanejar' };
    const r = this.proposePlan(graph, proposta);
    if (r.ok) this.replans++;
    return r;
  }

  get replanCount(): number {
    return this.replans;
  }
}
