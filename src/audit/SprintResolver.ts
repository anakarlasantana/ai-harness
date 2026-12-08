import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { z } from 'zod';
import type { SprintRuleSchema } from './AuditContract.js';

const run = promisify(execFile);

/**
 * SprintResolver — a branch nasceu da sprint certa?
 *
 * FUNDAMENTO: este é o gate mais barato que existe e o que mais salvou tempo
 * na prática. Uma branch criada há 171 commits da sprint faz o auditor provar
 * uma versão que ninguém vai entregar. Descobrir isso no fim custa a auditoria
 * inteira; descobrir no início custa um `git rev-list --count`.
 *
 * SÓ LEITURA: usa `git fetch` opcional e `rev-list`/`rev-parse`. Nunca faz
 * checkout, merge ou reset — quem muda a árvore de trabalho é o alvo.
 */

export type SprintBranchStatus = 'up-to-date' | 'behind' | 'unknown' | 'missing';

export interface SprintBranchReport {
  repo: string;
  /** Branch de trabalho auditada (ex.: `feature/59076`). */
  branch: string;
  /** Branch da sprint derivada do card (ex.: `feature/sprint-2026-019`). */
  sprintBranch: string | null;
  status: SprintBranchStatus;
  /** Commits que faltam na branch de trabalho. */
  behind: number;
  /** Commits que a branch tem além da sprint. */
  ahead: number;
  /** Commits que faltam (máx. 15), para o laudo dizer o que falta. */
  missingCommits: string[];
  /** `stop` (do contrato) transforma atraso em bloqueio. */
  blocks: boolean;
  detail: string;
}

export interface ResolveSprintOptions {
  /** Valor de origem: `Iteration Path` do card ou algo equivalente. */
  iterationPath?: string;
  /** Sobrescreve o nome da branch de trabalho. */
  branch?: string;
  /** `git fetch origin` antes de medir. */
  fetch?: boolean;
}

type SprintRule = z.infer<typeof SprintRuleSchema>;

/**
 * Deriva o nome da branch da sprint a partir do Iteration Path.
 *
 * `Tribo IN\Sprint-2026-019` + pattern `Sprint-(\d{4}-\d{3})` →
 * `feature/sprint-2026-019`. Sem pattern, tenta o último segmento do path.
 * Exportada porque é a parte pura e é o que o teste exercita.
 */
export function deriveSprintBranch(
  iterationPath: string | undefined,
  rule: Pick<SprintRule, 'pattern' | 'branch'>,
): string | null {
  if (!iterationPath) return null;

  const template = rule.branch ?? 'feature/sprint-{1}';
  const valor = iterationPath.trim();

  if (rule.pattern) {
    const re = new RegExp(rule.pattern);
    const m = re.exec(valor);
    if (!m) return null;

    // `{1}` = grupo 1; `{0}` = match inteiro.
    return template.replace(/\{(\d+)\}/g, (_, g: string) => m[Number(g)] ?? '');
  }

  // Sem pattern: o último segmento do path vira o sufixo, normalizado.
  const ultimo = valor.split(/[\\/]/).filter(Boolean).pop();
  if (!ultimo) return null;

  const slug = ultimo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return template.replace(/\{1\}/g, slug).replace(/\{0\}/g, slug);
}

interface GitResult {
  code: number;
  stdout: string;
}

/** Executa git sem shell; devolve o exit code em vez de lançar. */
async function git(cwd: string, args: string[]): Promise<GitResult> {
  try {
    const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 });
    return { code: 0, stdout };
  } catch (err) {
    const e = err as { code?: unknown; stdout?: unknown };
    return { code: typeof e.code === 'number' ? e.code : -1, stdout: typeof e.stdout === 'string' ? e.stdout : '' };
  }
}

async function countCommits(cwd: string, range: string): Promise<number> {
  const res = await git(cwd, ['rev-list', '--count', range]);
  return res.code === 0 ? Number.parseInt(res.stdout.trim(), 10) || 0 : 0;
}

/** Prefere a ref remota: a base é compartilhada e o local costuma estar velho. */
async function resolveRef(cwd: string, branch: string): Promise<string | null> {
  for (const ref of [`origin/${branch}`, branch]) {
    const res = await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (res.code === 0 && res.stdout.trim()) return ref;
  }
  return null;
}

/**
 * Mede uma branch de trabalho contra a branch da sprint.
 *
 * `status: 'missing'` quando alguma das duas não existe no repo: é diferente de
 * `behind` e o laudo precisa distinguir ("não auditei porque não achei a
 * branch" ≠ "não auditei porque está atrasada").
 */
export async function checkSprintBranch(
  repoPath: string,
  rule: SprintRule,
  opts: ResolveSprintOptions = {},
): Promise<SprintBranchReport> {
  const branch = opts.branch ?? (await git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  const sprintBranch = deriveSprintBranch(opts.iterationPath, rule);

  const base: SprintBranchReport = {
    repo: repoPath,
    branch,
    sprintBranch,
    status: 'unknown',
    behind: 0,
    ahead: 0,
    missingCommits: [],
    blocks: false,
    detail: '',
  };

  if (!sprintBranch) {
    return { ...base, detail: 'sem Iteration Path para derivar a sprint (passe --iteration ou declare sprint.pattern)' };
  }

  if (opts.fetch === true) await git(repoPath, ['fetch', 'origin', '--quiet']);

  const [workRef, sprintRef] = await Promise.all([
    resolveRef(repoPath, branch),
    resolveRef(repoPath, sprintBranch),
  ]);

  if (!workRef || !sprintRef) {
    const faltando = [!workRef ? branch : null, !sprintRef ? sprintBranch : null].filter(Boolean);
    return { ...base, status: 'missing', detail: `branch ausente no repo: ${faltando.join(', ')}` };
  }

  const [behind, ahead] = await Promise.all([
    countCommits(repoPath, `${workRef}..${sprintRef}`),
    countCommits(repoPath, `${sprintRef}..${workRef}`),
  ]);

  const log = await git(repoPath, ['log', '--oneline', '--no-merges', `-15`, `${workRef}..${sprintRef}`]);
  const missingCommits = log.stdout.split('\n').map((l) => l.trim()).filter(Boolean);

  const status: SprintBranchStatus = behind > 0 ? 'behind' : 'up-to-date';
  const blocks = rule.whenBehind === 'stop' && behind > 0;

  return {
    ...base,
    status,
    behind,
    ahead,
    missingCommits,
    blocks,
    detail:
      behind > 0
        ? `${branch} está ${behind} commit(s) atrás de ${sprintBranch} e ${ahead} à frente`
        : `${branch} está atualizada em relação a ${sprintBranch} (${ahead} à frente)`,
  };
}

/** Resumo curto para o CLI — uma linha por repo. */
export function formatSprintReport(report: SprintBranchReport): string {
  const icone =
    report.status === 'up-to-date' ? '✅' : report.status === 'behind' ? (report.blocks ? '⛔' : '⚠️') : '⏭️';
  return `${icone} ${report.detail}`;
}
