/**
 * PHASE-05 U3 (Parte 5) — `IntegrationManager`: integra as branches das tarefas
 * numa branch única (`harness/<trace>/integration`), um commit por tarefa.
 *
 * Para cada tarefa `done` (em ordem topológica):
 *   1. rebase da branch da tarefa sobre a integração atual (na worktree da
 *      tarefa; a branch do USUÁRIO nunca é reescrita — PAR-02);
 *   2. conflito → aborta o rebase; estado `needs_rebase`; o agente recebe o
 *      conflito (arquivos) e resolve (P-07);
 *   3. verificador da tarefa de novo sobre o resultado;
 *   4. `merge --no-ff` na integração (um commit por tarefa — P-09);
 *   5. verificador de integração → falha: revert do merge e tarefa `blocked` (PAR-03).
 */
import { execFileSync } from 'node:child_process';

export interface IntegrationResult {
  ok: boolean;
  /** 'merged' | 'needs_rebase' | 'integration_failed' | 'nothing' */
  outcome: 'merged' | 'needs_rebase' | 'integration_failed' | 'nothing';
  reason?: string;
  /** arquivos em conflito (needs_rebase). */
  conflictFiles?: string[];
}

export interface IntegrateTaskInput {
  repo: string;
  trace: string;
  taskId: string;
  /** Branch da tarefa (worktree). */
  taskBranch: string;
  /** Worktree da tarefa (onde o rebase roda). */
  worktree?: string;
  /** Verificador da tarefa pós-rebase (exit code). */
  verifyTask?: () => Promise<{ ok: boolean; output: string }>;
  /** Verificador de integração (após o merge). */
  verifyIntegration?: () => Promise<{ ok: boolean; output: string }>;
}

function git(repo: string, args: string[], opts: { cwd?: string } = {}): { ok: boolean; stdout: string; stderr: string } {
  try {
    const env = { ...process.env };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k as keyof NodeJS.ProcessEnv];
    const stdout = execFileSync('git', ['-C', opts.cwd ?? repo, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'], env });
    return { ok: true, stdout, stderr: '' };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? '' };
  }
}

export class IntegrationManager {
  constructor(
    private readonly repo: string,
    private readonly trace: string,
  ) {}

  integrationBranch(): string {
    return `harness/${this.trace}/integration`;
  }

  async integrateTask(input: IntegrateTaskInput): Promise<IntegrationResult> {
    const integ = this.integrationBranch();
    const onde = input.worktree ?? input.repo;

    // 1. rebase da branch da tarefa sobre a integração (na worktree da tarefa)
    const rb = git(input.repo, ['rebase', integ], { cwd: onde });
    if (!rb.ok) {
      // 2. conflito → aborta e devolve os arquivos
      git(input.repo, ['rebase', '--abort'], { cwd: onde });
      const conflitos = git(input.repo, ['diff', '--name-only', '--diff-filter=U'], { cwd: onde }).stdout.split('\n').filter(Boolean);
      return { ok: false, outcome: 'needs_rebase', reason: rb.stderr.trim() || 'conflito no rebase', conflictFiles: conflitos };
    }

    // 3. verificador da tarefa de novo
    if (input.verifyTask) {
      const v = await input.verifyTask();
      if (!v.ok) return { ok: false, outcome: 'needs_rebase', reason: `verificador da tarefa falhou: ${v.output.slice(0, 200)}` };
    }

    // 4. merge --no-ff → um commit por tarefa
    const mg = git(input.repo, ['merge', '--no-ff', '-m', `integrate ${input.taskId} (${this.trace})`, input.taskBranch]);
    if (!mg.ok) return { ok: false, outcome: 'needs_rebase', reason: mg.stderr.trim() || 'merge falhou' };

    // 5. verificador de integração → revert em falha
    if (input.verifyIntegration) {
      const vi = await input.verifyIntegration();
      if (!vi.ok) {
        // O merge é um merge commit (--no-ff): o revert precisa da mainline (`-m 1`).
        git(input.repo, ['revert', '--no-edit', '-m', '1', 'HEAD']);
        return { ok: false, outcome: 'integration_failed', reason: `verificador de integração falhou: ${vi.output.slice(0, 200)}` };
      }
    }

    return { ok: true, outcome: 'merged' };
  }
}
