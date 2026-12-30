/**
 * PHASE-03 U1 — `TaskGraph`: o grafo de tarefas persistido (spec 3.4).
 *
 * Cada nó tem estado com TRANSIÇÕES VÁLIDAS; qualquer outra transição lança
 * erro (RUN-03). A construção reprova ciclo de dependência. Só uma tarefa que
 * escreve roda por vez (paralelismo de escrita é a Fase 5).
 */

export type TaskState =
  | 'pending'
  | 'ready'
  | 'running'
  | 'verifying'
  | 'retry'
  | 'blocked'
  | 'awaiting_human'
  | 'done'
  | 'cancelled'
  | 'integrated'
  | 'rolled_back';

export interface Evidence {
  kind: 'command' | 'diff' | 'artifact';
  ref: string;
  ok: boolean;
  at: string;
  sha?: string;
}

export interface TaskResultClaim {
  criterion: string;
  evidenceRef: string;
}

export interface TaskResult {
  status: 'completed' | 'failed' | 'needs_input';
  summary: string;
  claims: TaskResultClaim[];
  questions: string[];
}

export interface VerifierSpec {
  /** ids de `security.commands` declarados pelo alvo. */
  commands: string[];
  requireDiffInScope: boolean;
  requireCoverage?: string[];
}

export interface TaskNode {
  id: string;
  goal: string;
  dependsOn: string[];
  /** globs de `TaskPlan.escopo`. */
  scope: string[];
  boundary: 'produto' | 'teste' | '?';
  covers: string[];
  repos: string[];
  verifier: VerifierSpec;
  maxAttempts: number;
  state: TaskState;
  attempts: number;
  agent?: { persona: string; model?: string };
  worktrees?: Record<string, string>;
  result?: TaskResult;
  evidence: Evidence[];
  blockedReason?: string;
  updatedAt: string;
}

export interface TaskGraphModel {
  v: 1;
  trace: string;
  tasks: TaskNode[];
}

/** Transições válidas (spec 3.4). Qualquer outra lança `InvalidTransitionError`. */
export const VALID_TRANSITIONS: Record<TaskState, TaskState[]> = {
  pending: ['ready'],
  ready: ['running'],
  running: ['verifying', 'awaiting_human', 'cancelled'],
  awaiting_human: ['running'],
  verifying: ['done', 'retry', 'blocked'],
  retry: ['running'],
  blocked: ['pending'],
  done: ['integrated'],
  integrated: ['rolled_back'],
  cancelled: [],
  rolled_back: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    public readonly taskId: string,
    public readonly from: TaskState,
    public readonly to: TaskState,
  ) {
    super(`transição inválida para "${taskId}": ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export class TaskGraph {
  private readonly byId = new Map<string, TaskNode>();

  constructor(
    public readonly trace: string,
    tasks: TaskNode[],
  ) {
    for (const t of tasks) {
      if (this.byId.has(t.id)) throw new Error(`tarefa duplicada no grafo: "${t.id}"`);
      this.byId.set(t.id, { ...t, dependsOn: [...t.dependsOn], evidence: [...t.evidence] });
    }
    this.assertAcyclic();
  }

  static fromModel(model: TaskGraphModel): TaskGraph {
    return new TaskGraph(model.trace, model.tasks);
  }

  toModel(): TaskGraphModel {
    return { v: 1, trace: this.trace, tasks: this.all().map((t) => ({ ...t })) };
  }

  all(): TaskNode[] {
    return [...this.byId.values()];
  }

  get(id: string): TaskNode | undefined {
    return this.byId.get(id);
  }

  /** Uma dependência pode ser satisfeita por `done` ou `integrated`. */
  static satisfied(state: TaskState): boolean {
    return state === 'done' || state === 'integrated';
  }

  /** `pending → ready` quando TODAS as dependências estão satisfeitas. */
  refreshReady(): string[] {
    const prontas: string[] = [];
    for (const t of this.byId.values()) {
      if (t.state !== 'pending') continue;
      if (t.dependsOn.every((d) => TaskGraph.satisfied(this.byId.get(d)?.state ?? 'pending'))) {
        this.transition(t.id, 'ready');
        prontas.push(t.id);
      }
    }
    return prontas;
  }

  /** Tarefas despacháveis: `ready` e `retry` (re-tentativa). */
  readyTasks(): string[] {
    return this.all().filter((t) => t.state === 'ready' || t.state === 'retry').map((t) => t.id);
  }

  /** Adiciona um nó (Supervisor: plan.propose) e revalida o acyclic. */
  add(node: TaskNode): void {
    if (this.byId.has(node.id)) throw new Error(`tarefa já existe no grafo: "${node.id}"`);
    this.byId.set(node.id, { ...node, dependsOn: [...node.dependsOn], evidence: [...node.evidence] });
    this.assertAcyclic();
  }

  /** PHASE-05 U2 (PAR-01): pares de tarefas com escopo sobreposto (sem dep. explícita). */
  overlapPairs(): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    const ts = this.all();
    for (let i = 0; i < ts.length; i++) {
      for (let j = i + 1; j < ts.length; j++) {
        const a = ts[i]!, b = ts[j]!;
        if (scopeOverlap(a.scope, b.scope) && !a.dependsOn.includes(b.id) && !b.dependsOn.includes(a.id)) {
          out.push([a.id, b.id]);
        }
      }
    }
    return out;
  }

  /** PHASE-05 U2 (PAR-01): cria dependência implícita (b depende de a) e registra. */
  addImplicitDependency(dependent: string, on: string): void {
    const t = this.byId.get(dependent);
    if (!t) throw new Error(`tarefa não existe: "${dependent}"`);
    if (!t.dependsOn.includes(on)) t.dependsOn.push(on);
    this.assertAcyclic();
  }

  /** Aplica uma transição; inválida → lança e NÃO grava (RUN-03). */
  transition(id: string, to: TaskState): TaskNode {
    const t = this.byId.get(id);
    if (!t) throw new Error(`tarefa não existe no grafo: "${id}"`);
    if (!VALID_TRANSITIONS[t.state].includes(to)) {
      throw new InvalidTransitionError(id, t.state, to);
    }
    t.state = to;
    t.updatedAt = new Date().toISOString();
    return t;
  }

  /** Ciclo de dependência reprova na construção (U1). */
  private assertAcyclic(): void {
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string, caminho: string[]): void => {
      if (done.has(id)) return;
      if (visiting.has(id)) {
        throw new Error(`ciclo de dependência: ${[...caminho, id].join(' → ')}`);
      }
      visiting.add(id);
      const t = this.byId.get(id);
      for (const d of t?.dependsOn ?? []) {
        if (!this.byId.has(d)) throw new Error(`tarefa "${id}" depende de "${d}" que não está no grafo`);
        visit(d, [...caminho, id]);
      }
      visiting.delete(id);
      done.add(id);
    };
    for (const id of this.byId.keys()) visit(id, []);
  }
}


/**
 * PHASE-05 U2 (PAR-01) — sobreposição de escopo entre duas tarefas.
 * Dois globs se sobrepõem quando o mesmo caminho pode casar ambos (prefixo
 * comum). Devolve o id da outra tarefa (o 1º que sobrepõe), ou null.
 */
export function scopeOverlap(scopeA: string[], scopeB: string[]): boolean {
  const a = scopeA.map((s) => s.replace(/\*\*$/, '').replace(/\*$/, ''));
  const b = scopeB.map((s) => s.replace(/\*\*$/, '').replace(/\*$/, ''));
  return a.some((x) => b.some((y) => x === y || x.startsWith(y) || y.startsWith(x)));
}
