import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface BaselineResult {
  baseRef: string;
  failedOnHead: string[];
  failedOnBase: string[];
  introduced: string[];
  preExisting: string[];
  fixed: string[];
  error?: string;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const SAFE_PATH = /^[\w./@-]+$/;

/** Extrai os arquivos de teste que falharam na saída do vitest (sem duplicar, ordem estável). */
export function parseFailedTestFiles(output: string): string[] {
  const seen = new Set<string>();
  for (const raw of output.replace(ANSI, '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const head = /^\s*(?:FAIL|❯)\s+(.*)$/.exec(line);
    if (!head) continue;
    // corta no primeiro ' >' ou ' ['; depois procura o caminho do teste
    let rest = head[1] ?? '';
    for (const sep of [' >', ' [']) {
      const i = rest.indexOf(sep);
      if (i >= 0) rest = rest.slice(0, i);
    }
    const m = /([\w./@-]+?\.(?:spec|test)\.ts)(?::\d+(?::\d+)?)?(?=\s|$)/.exec(rest);
    if (m?.[1]) seen.add(m[1]);
  }
  return [...seen];
}

/** Classifica as falhas do head contra as da base. */
export function compareFailures(
  baseRef: string,
  failedOnHead: string[],
  failedOnBase: string[],
): BaselineResult {
  const head = new Set(failedOnHead);
  const base = new Set(failedOnBase);
  return {
    baseRef,
    failedOnHead: [...failedOnHead],
    failedOnBase: [...failedOnBase],
    introduced: failedOnHead.filter((f) => !base.has(f)),
    preExisting: failedOnHead.filter((f) => base.has(f)),
    fixed: failedOnBase.filter((f) => !head.has(f)),
  };
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Ambiente sem GIT_* herdado — o repo alvo define o próprio contexto. */
function gitEnvLimpo(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
    delete env[k];
  }
  return env;
}

/** Roda os testes dos arquivos numa worktree descartável da base e compara com o head. */
export async function runOnBaseline(opts: {
  repoPath: string;
  baseRef: string;
  files: string[];
  command: string;
  timeoutMs?: number;
}): Promise<BaselineResult> {
  const { repoPath, baseRef, command } = opts;
  if (opts.files.length === 0) return compareFailures(baseRef, [], []);

  const files = opts.files.filter((f) => SAFE_PATH.test(f));
  let tmp: string | null = null;
  let worktreeAdded = false;
  try {
    tmp = await mkdtemp(path.join(tmpdir(), 'harness-baseline-'));
    // Ambiente limpo: sob `pre-commit` o git exporta GIT_INDEX_FILE do repo que
    // está commitando. Herdado, o `worktree add` tenta abrir o index do OUTRO
    // repo e falha ("index file open failed") — bloqueando o commit por um erro
    // que não existe. Isolar é o que torna o baseline utilizável em hook.
    await execFileAsync('git', ['worktree', 'add', '--detach', tmp, baseRef], {
      cwd: repoPath,
      env: gitEnvLimpo(),
    });
    worktreeAdded = true;

    const modules = path.join(repoPath, 'node_modules');
    if (existsSync(modules)) await symlink(modules, path.join(tmp, 'node_modules'), 'dir');

    const full = command.split('{files}').join(files.join(' '));
    let output = '';
    try {
      const { stdout, stderr } = await execFileAsync('bash', ['-lc', full], {
        cwd: tmp,
        timeout: opts.timeoutMs ?? 300_000,
        maxBuffer: 64 * 1024 * 1024,
      });
      output = `${stdout}\n${stderr}`;
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; killed?: boolean; code?: unknown };
      // código de saída != 0 é o caso normal de teste falhando; timeout/spawn é erro real
      if (e.killed || typeof e.code !== 'number') throw err;
      output = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
    }

    const wanted = new Set(files);
    const failedOnBase = parseFailedTestFiles(output).filter((f) => wanted.has(f));
    return compareFailures(baseRef, opts.files, failedOnBase);
  } catch (err) {
    return { ...compareFailures(baseRef, opts.files, []), error: messageOf(err) };
  } finally {
    if (tmp) {
      if (worktreeAdded) {
        await execFileAsync('git', ['worktree', 'remove', '--force', tmp], { cwd: repoPath }).catch(
          () => undefined,
        );
      }
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      await execFileAsync('git', ['worktree', 'prune'], { cwd: repoPath }).catch(() => undefined);
    }
  }
}
