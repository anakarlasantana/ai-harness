/**
 * PHASE-03 U7 — `TaskRunner`: execução SEQUENCIAL do grafo (spec 3.5).
 *
 * Só uma tarefa que escreve roda por vez. Para cada tarefa pronta:
 *   ready → running → (agent) → verifying → done | retry | blocked
 * O agente é injetado (`runAgent`: Orchestrator.run com ToolExecutor + concessão
 * da tarefa); o verificador é o `VerificationEngine`. O estado é persistido a
 * cada transição pelo `TaskStore` (checkpoint). Cancelar aborta a tarefa
 * corrente (AbortController).
 */
import { VerificationEngine, type VerifyResult } from './VerificationEngine.js';
import { TaskGraph, type TaskNode, type TaskResult } from './TaskGraph.js';
import type { TaskStore } from './TaskStore.js';
import type { WorkspaceManager } from './WorkspaceManager.js';

export interface TaskRunnerDeps {
  graph: TaskGraph;
  store?: TaskStore;
  workspace?: WorkspaceManager;
  verification?: VerificationEngine;
  /** Executa o agente da tarefa e devolve o TaskResult estruturado. */
  runAgent: (task: TaskNode, signal: AbortSignal) => Promise<TaskResult>;
  /** Verificador por comando (injetado no VerificationEngine). */
  runCommand?: (id: string, worktree: string) => Promise<{ ok: boolean; output: string }>;
  /** Base para o worktree da tarefa (caminho de um repositório). */
  repoOf?: (task: TaskNode) => string | undefined;
  log?: (m: string) => void;
}

export interface RunSummary {
  done: string[];
  blocked: string[];
  cancelled: string[];
  pending: string[];
}

export class TaskRunner {
  private readonly abort = new AbortController();

  constructor(private readonly deps: TaskRunnerDeps) {}

  cancel(): void {
    this.abort.abort();
  }

  /** Executa o grafo até não haver mais tarefa pronta (sequencial). */
  async run(maxSteps = 100): Promise<RunSummary> {
    const { graph } = this.deps;
    const verification = this.deps.verification ?? new VerificationEngine();

    for (let step = 0; step < maxSteps; step++) {
      if (this.abort.signal.aborted) break;
      const prontas = graph.refreshReady();
      if (prontas.length === 0) break;
      const taskId = prontas[0]!;
      const task = graph.get(taskId)!;

      graph.transition(taskId, 'running');
      this.deps.store?.save(graph);
      task.attempts += 1;

      let result: TaskResult;
      try {
        result = await this.deps.runAgent(task, this.abort.signal);
      } catch (err) {
        // cancelamento
        if (this.abort.signal.aborted || /abort/i.test((err as Error).name)) {
          graph.transition(taskId, 'cancelled');
          this.deps.store?.save(graph);
          break;
        }
        result = { status: 'failed', summary: (err as Error).message.slice(0, 500), claims: [], questions: [] };
      }
      task.result = result;

      // needs_input → awaiting_human
      if (result.status === 'needs_input') {
        graph.transition(taskId, 'awaiting_human');
        this.deps.store?.save(graph);
        continue;
      }

      graph.transition(taskId, 'verifying');
      this.deps.store?.save(graph);

      // worktree da tarefa (quando há workspace)
      const repo = this.deps.repoOf?.(task);
      let worktree = repo ?? '';
      if (this.deps.workspace && repo) {
        const prep = this.deps.workspace.prepare(repo, taskId);
        worktree = prep.dir;
      }

      const ver: VerifyResult = await verification.verify({
        task,
        worktree,
        attemptStartedAt: new Date(Date.now() - 1000).toISOString(),
        runCommand: this.deps.runCommand,
      });

      if (ver.ok && result.status === 'completed') {
        graph.transition(taskId, 'done');
        this.deps.store?.save(graph);
      } else if (task.attempts < task.maxAttempts) {
        graph.transition(taskId, 'retry');
        this.deps.store?.save(graph);
        graph.transition(taskId, 'running');
        this.deps.store?.save(graph);
      } else {
        task.blockedReason = ver.reason ?? result.status;
        graph.transition(taskId, 'blocked');
        this.deps.store?.save(graph);
      }
    }

    const all = graph.all();
    return {
      done: all.filter((t) => t.state === 'done').map((t) => t.id),
      blocked: all.filter((t) => t.state === 'blocked').map((t) => t.id),
      cancelled: all.filter((t) => t.state === 'cancelled').map((t) => t.id),
      pending: all.filter((t) => t.state === 'pending').map((t) => t.id),
    };
  }
}
