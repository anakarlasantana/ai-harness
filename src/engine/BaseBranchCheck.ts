import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * BaseBranchCheck — descobre qual branch-base está mais próxima da branch de
 * trabalho e se há atraso ou conflito. Somente leitura: nunca altera a árvore
 * de trabalho nem o index (usa `merge-tree --write-tree`, que só grava objetos).
 */

export interface BaseCandidate {
  ref: string;
  /** Commits em candidate..branch. */
  ahead: number;
  /** Commits em branch..candidate. */
  behind: number;
  /** Data ISO do merge-base. */
  mergeBaseDate: string;
  /** O candidato é ancestral da branch. */
  containsTip: boolean;
  /** Arquivos em conflito; `null` quando não foi possível determinar. */
  conflicts: string[] | null;
}

export type BaseStatus = 'up-to-date' | 'behind' | 'conflicts' | 'unknown';

export interface BaseBranchReport {
  repo: string;
  branch: string;
  candidates: BaseCandidate[];
  closest: string | null;
  status: BaseStatus;
}

export interface BaseBranchOptions {
  fetch?: boolean;
  maxPerPattern?: number;
}

interface GitResult {
  code: number;
  stdout: string;
}

/** Executa git sem shell; devolve o exit code em vez de lançar. */
async function git(cwd: string, args: string[]): Promise<GitResult> {
  try {
    const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 });
    return { code: 0, stdout };
  } catch (err) {
    const e = err as { code?: unknown; stdout?: unknown };
    const code = typeof e.code === 'number' ? e.code : -1;
    return { code, stdout: typeof e.stdout === 'string' ? e.stdout : '' };
  }
}

/** Converte um glob simples em RegExp; `*` casa qualquer sequência, inclusive barras. */
export function globToRegExp(glob: string): RegExp {
  const body = glob
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}$`);
}

/** Ordenação natural decrescente (números comparados como números). */
export function naturalSortDesc(names: string[]): string[] {
  const collator = new Intl.Collator('en', { numeric: true });
  return [...names].sort((a, b) => collator.compare(b, a));
}

/**
 * Lista nomes de refs normalizados (sem `origin/`), preferindo o REMOTO: a base é
 * compartilhada e o local costuma ficar defasado (ex.: sprint reescrita no origin).
 */
async function listRefs(repoPath: string): Promise<Map<string, string>> {
  const res = await git(repoPath, [
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
    'refs/remotes/origin',
  ]);
  const refs = new Map<string, string>(); // nome normalizado -> ref real
  const lines = res.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (!line.startsWith('origin/') || line === 'origin/HEAD') continue;
    refs.set(line.slice('origin/'.length), line);
  }
  for (const line of lines) {
    if (line === 'origin' || line.startsWith('origin/')) continue;
    if (!refs.has(line)) refs.set(line, line);
  }
  return refs;
}

/** Arquivos em conflito a partir da saída de `merge-tree --name-only`. */
function parseConflicts(stdout: string): string[] {
  const lines = stdout.split('\n');
  const files: string[] = [];
  for (const line of lines.slice(1)) {
    if (line === '') break;
    files.push(line);
  }
  return files;
}

async function conflictsOf(repoPath: string, branch: string, ref: string): Promise<string[] | null> {
  const res = await git(repoPath, ['merge-tree', '--write-tree', '--name-only', branch, ref]);
  if (res.code === 0) return [];
  if (res.code === 1) return parseConflicts(res.stdout);
  return null;
}

async function countCommits(repoPath: string, range: string): Promise<number> {
  const res = await git(repoPath, ['rev-list', '--count', range]);
  return res.code === 0 ? Number.parseInt(res.stdout.trim(), 10) || 0 : 0;
}

async function evaluate(repoPath: string, branch: string, ref: string): Promise<BaseCandidate> {
  const [ahead, behind, anc, mb, conflicts] = await Promise.all([
    countCommits(repoPath, `${ref}..${branch}`),
    countCommits(repoPath, `${branch}..${ref}`),
    git(repoPath, ['merge-base', '--is-ancestor', ref, branch]),
    git(repoPath, ['merge-base', ref, branch]),
    conflictsOf(repoPath, branch, ref),
  ]);
  let mergeBaseDate = '';
  const sha = mb.stdout.trim();
  if (mb.code === 0 && sha) {
    const d = await git(repoPath, ['log', '-1', '--format=%cI', sha]);
    mergeBaseDate = d.stdout.trim();
  }
  return { ref, ahead, behind, mergeBaseDate, containsTip: anc.code === 0, conflicts };
}

export async function checkBaseBranches(
  repoPath: string,
  branch: string,
  patterns: string[],
  opts: BaseBranchOptions = {},
): Promise<BaseBranchReport> {
  const max = opts.maxPerPattern ?? 2;
  if (opts.fetch === true) await git(repoPath, ['fetch', 'origin', '--quiet']);

  const refs = await listRefs(repoPath);
  const names = [...refs.keys()].filter((n) => n !== branch);

  const chosen: string[] = [];
  for (const pattern of patterns) {
    const matched = pattern.includes('*')
      ? naturalSortDesc(names.filter((n) => globToRegExp(pattern).test(n)))
      : names.filter((n) => n === pattern);
    for (const n of matched.slice(0, max)) {
      if (!chosen.includes(n)) chosen.push(n);
    }
  }

  const candidates: BaseCandidate[] = [];
  for (const name of chosen) {
    const ref = refs.get(name);
    if (ref !== undefined) candidates.push(await evaluate(repoPath, branch, ref));
  }

  let closest: BaseCandidate | null = null;
  for (const c of candidates) {
    if (
      closest === null ||
      c.ahead < closest.ahead ||
      (c.ahead === closest.ahead && c.mergeBaseDate > closest.mergeBaseDate)
    ) {
      closest = c;
    }
  }

  let status: BaseStatus = 'unknown';
  if (closest !== null) {
    if (closest.conflicts !== null && closest.conflicts.length > 0) status = 'conflicts';
    else if (closest.behind > 0) status = 'behind';
    else status = 'up-to-date';
  }

  return { repo: repoPath, branch, candidates, closest: closest?.ref ?? null, status };
}
