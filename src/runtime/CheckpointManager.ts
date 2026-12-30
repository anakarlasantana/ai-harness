/**
 * PHASE-03 U9 — `CheckpointManager`: rollback por tarefa (spec 3.4).
 *
 * Antes da integração: remove a worktree e a branch da tarefa.
 * Depois da integração: `git revert` do commit da tarefa na branch de integração.
 * NUNCA usa `reset`, nunca força. Revert com conflito → reporta o motivo (o
 * chamador poe a tarefa em `blocked`).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { worktreeDir } from './WorkspaceManager.js';
import { harnessHome } from '../core/AgentEvent.js';

/** Env sem as variáveis GIT_* herdadas (o pre-commit hook as define; `-C repo` já basta). */
function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k];
  return env;
}


export interface RollbackResult {
  ok: boolean;
  /** o que foi feito: worktree/branch removidos ou revert. */
  action: 'worktree_removed' | 'reverted' | 'nothing' | 'conflict';
  reason?: string;
}

function git(repo: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv() });
    return { ok: true, stdout, stderr: '' };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? '' };
  }
}

export class CheckpointManager {
  constructor(
    private readonly target: string,
    private readonly trace: string,
    private readonly home: string = harnessHome(),
  ) {}

  /**
   * Rollback da tarefa no repositório `repo`.
   * `integrated`: se a tarefa já foi integrada (precisa de revert); senão, remove
   * worktree + branch.
   */
  rollbackTask(repo: string, taskId: string, integrated: boolean): RollbackResult {
    const branch = `harness/${this.trace}/${taskId}`;
    const dir = worktreeDir(this.target, this.trace, taskId, repo.split('/').pop() ?? repo, this.home);

    if (!integrated) {
      // antes da integração: remove a worktree e a branch da tarefa
      if (fs.existsSync(dir)) {
        const rm = git(repo, ['worktree', 'remove', '--force', dir]);
        if (!rm.ok) return { ok: false, action: 'worktree_removed', reason: rm.stderr.trim() };
      }
      const br = git(repo, ['branch', '-D', branch]);
      if (!br.ok && !/not found/i.test(br.stderr)) {
        return { ok: false, action: 'worktree_removed', reason: br.stderr.trim() };
      }
      return { ok: true, action: 'worktree_removed' };
    }

    // depois da integração: git revert do commit da tarefa (nunca reset/force)
    const sha = git(repo, ['rev-parse', `refs/heads/${branch}`]);
    if (!sha.ok) return { ok: true, action: 'nothing', reason: 'branch da tarefa não existe' };
    const rv = git(repo, ['revert', '--no-edit', sha.stdout.trim()]);
    if (!rv.ok) return { ok: false, action: 'conflict', reason: rv.stderr.trim() || rv.stdout.trim() };
    return { ok: true, action: 'reverted' };
  }
}
