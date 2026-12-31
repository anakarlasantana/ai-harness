/**
 * PHASE-03 U7 + PHASE-05 U1 — `TaskRunner`: execução do grafo, SEQUENCIAL por
 * padrão (`maxParallel = 1`) e PARALELA quando o teto é > 1 (PHASE-05 Parte 5).
 *
 * Só uma tarefa que escreve roda por vez quando `maxParallel = 1`.
 * Com `maxParallel > 1`, as tarefas `ready` são despachadas até o teto; cada uma
 * na sua worktree; falha isolada não derruba as outras (P-04/P-05).
 *
 * Para cada tarefa: ready → running → (agent) → verifying → done | retry | blocked.
 * O agente é injetado (`runAgent`); o verificador é o `VerificationEngine`; o
 * checkpoint é o `TaskStore`. Cancelar aborta com `AbortController`.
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
  /** PHASE-05 U1: teto de concorrência (default 1 = sequencial). */
  maxParallel?: number;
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
  /** Quantas tarefas-estado estão em `running` neste instante (P-02). */
  private running = 0;
  /** Marca a maior concorrência observada (para teste de teto). */
  private maxConcurrencySeen = 0;

  constructor(private readonly deps: TaskRunnerDeps) {}

  cancel(): void {
    this.abort.abort();
  }

  /** Maior concorrência observada (para P-02). */
  get observedMaxParallel(): number {
    return this.maxConcurrencySeen;
  }

  /** Executa o grafo até não haver mais tarefa pronta. */
  async run(maxSteps = 200): Promise<RunSummary> {
    const { graph } = this.deps;
    const maxParallel = Math.max(1, Math.floor(this.deps.maxParallel ?? 1));
    const emAndamento = new Set<Promise<void>>();

    for (let step = 0; step < maxSteps; step++) {
      if (this.abort.signal.aborted) break;

      // P-02: só despacha enquanto houver vaga abaixo do teto.
      while (this.running < maxParallel) {
        graph.refreshReady(); // pending → ready quando a dependência satisfez
        const prontas = graph.readyTasks();
        if (prontas.length === 0) break;
        const taskId = prontas[0]!;
        this.running++;
        this.maxConcurrencySeen = Math.max(this.maxConcurrencySeen, this.running);
        const tarefa = this.executarUma(taskId).finally(() => {
          this.running--;
          emAndamento.delete(tarefa);
        });
        emAndamento.add(tarefa);
      }

      if (emAndamento.size === 0) break;
      // espera UMA terminar e volta a despachar (o teto nunca é ultrapassado).
      await Promise.race(emAndamento);
    }

    await Promise.allSettled([...emAndamento]);
    const all = graph.all();
    return {
      done: all.filter((t) => t.state === 'done').map((t) => t.id),
      blocked: all.filter((t) => t.state === 'blocked').map((t) => t.id),
      cancelled: all.filter((t) => t.state === 'cancelled').map((t) => t.id),
      pending: all.filter((t) => t.state === 'pending').map((t) => t.id),
    };
  }

  /** Executa UMA tarefa (ready → running → verifying → done|retry|blocked). */
  private async executarUma(taskId: string): Promise<void> {
    const { graph } = this.deps;
    const verification = this.deps.verification ?? new VerificationEngine();
    const task = graph.get(taskId)!;

    graph.transition(taskId, 'running');
    this.deps.store?.save(graph);
    task.attempts += 1;

    let result: TaskResult;
    try {
      result = await this.deps.runAgent(task, this.abort.signal);
    } catch (err) {
      if (this.abort.signal.aborted || /abort/i.test((err as Error).name)) {
        graph.transition(taskId, 'cancelled');
        this.deps.store?.save(graph);
        return;
      }
      result = { status: 'failed', summary: (err as Error).message.slice(0, 500), claims: [], questions: [] };
    }
    task.result = result;

    if (result.status === 'needs_input') {
      graph.transition(taskId, 'awaiting_human');
      this.deps.store?.save(graph);
      return;
    }

    graph.transition(taskId, 'verifying');
    this.deps.store?.save(graph);

    const repo = this.deps.repoOf?.(task);
    let worktree = repo ?? '';
    if (this.deps.workspace && repo) {
      worktree = this.deps.workspace.prepare(repo, taskId).dir;
    }

    const ver: VerifyResult = await verification.verify({
      task,
      worktree,
      attemptStartedAt: new Date(Date.now() - 1000).toISOString(),
      runCommand: this.deps.runCommand,
    });

    if (ver.ok && result.status === 'completed') {
      // "comprovar a conclusão" (SUP-10/11): o critério só é comprovado com
      // registro — o Consolidator lê `task.evidence`. Sem isso o relatório
      // consolidado saía sem evidência por tarefa.
      const evidence = (task.evidence ??= []);
      evidence.push({
        kind: 'diff',
        ref: (ver.filesChanged ?? []).join(', ') || 'verificador ok (sem diff)',
        ok: true,
        at: new Date().toISOString(),
      });
      graph.transition(taskId, 'done');
      this.deps.store?.save(graph);
    } else if (task.attempts < task.maxAttempts) {
      // retry: deixa a tarefa em `retry` e o loop a re-despacha (retry → running).
      // (antes ia para `running` sem executor → tarefa fantasma).
      graph.transition(taskId, 'retry');
      this.deps.store?.save(graph);
    } else {
      task.blockedReason = ver.reason ?? result.status;
      graph.transition(taskId, 'blocked');
      this.deps.store?.save(graph);
    }
  }
}
