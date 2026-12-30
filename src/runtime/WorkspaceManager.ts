/**
 * PHASE-03 U4 — `WorkspaceManager`: worktree própria por tarefa (spec 3.4).
 *
 * - `ai run start` cria a branch de integração `harness/<trace>/integration` a partir
 *   do `HEAD` do usuário (em cada repositório). A árvore do usuário NÃO é tocada.
 * - Para cada tarefa que escreve e cada repositório tocado:
 *   `git worktree add <HARNESS_HOME>/worktrees/<target>/<trace>/<task>/<repo>`
 *   `-b harness/<trace>/<task>` `<base>`
 * - A árvore suja do usuário: o `start` registra o estado (hash de
 *   `git status --porcelain` + `git diff` + arquivos não rastreados) e segue,
 *   porque as worktrees partem do HEAD. O conteúdo não commitado fica FORA do
 *   trabalho do harness e intocado (P-11).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { harnessHome } from '../core/AgentEvent.js';

/** Env sem as variáveis GIT_* herdadas (o pre-commit hook as define; `-C repo` já basta). */
function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k];
  return env;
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

/** Hash do estado da árvore do usuário (status + diff + não rastreados). */
export function userTreeHash(repo: string): string {
  const status = git(repo, ['status', '--porcelain', '-uall']).stdout;
  const diff = git(repo, ['diff']).stdout;
  const staged = git(repo, ['diff', '--cached']).stdout;
  const h = createHash('sha256');
  h.update(status);
  h.update(diff);
  h.update(staged);
  return h.digest('hex');
}

/** Raiz das worktrees: `<HARNESS_HOME>/worktrees/<target>/<trace>/<task>/<repo>`. */
export function worktreeDir(target: string, trace: string, task: string, repo: string, home = harnessHome()): string {
  const seguro = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_') || 'x';
  return path.join(home, 'worktrees', seguro(target), seguro(trace), seguro(task), seguro(repo));
}

export class WorkspaceManager {
  constructor(
    private readonly target: string,
    private readonly trace: string,
    private readonly home: string = harnessHome(),
  ) {}

  /** Cria a branch de integração `harness/<trace>/integration` no HEAD do usuário. */
  createIntegrationBranch(repo: string): { ok: boolean; reason?: string } {
    const branch = `harness/${this.trace}/integration`;
    const existe = git(repo, ['rev-parse', '--verify', `refs/heads/${branch}`]).ok;
    if (existe) return { ok: true };
    const r = git(repo, ['branch', branch]);
    return r.ok ? { ok: true } : { ok: false, reason: r.stderr.trim() };
  }

  /** Cria a worktree da tarefa para um repositório, a partir da integração. */
  prepare(repo: string, taskId: string): { ok: boolean; dir: string; reason?: string } {
    const dir = worktreeDir(this.target, this.trace, taskId, path.basename(repo), this.home);
    const branch = `harness/${this.trace}/${taskId}`;
    const base = `harness/${this.trace}/integration`;

    if (fs.existsSync(dir)) return { ok: true, dir };
    fs.mkdirSync(path.dirname(dir), { recursive: true });

    const baseExists = git(repo, ['rev-parse', '--verify', `refs/heads/${base}`]).ok;
    const args = ['worktree', 'add', dir, '-b', branch, baseExists ? base : 'HEAD'];
    const r = git(repo, args);
    if (!r.ok) return { ok: false, dir, reason: r.stderr.trim() };
    return { ok: true, dir };
  }

  /** Caminho da worktree da tarefa (se existir). */
  dirOf(taskId: string, repo: string): string {
    return worktreeDir(this.target, this.trace, taskId, path.basename(repo), this.home);
  }
}
