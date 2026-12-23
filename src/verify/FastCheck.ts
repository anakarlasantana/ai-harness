import path from 'node:path';
import { execSafe } from '../engine/CommandRunner.js';
import { evaluateWeakened, type WeakenedPolicy } from '../audit/WeakenedBar.js';
import { parseFailedTestFiles, runOnBaseline } from '../engine/BaselineCompare.js';
import { diffAgainstNearestBase, resolveNearestBase, type DiffFile } from './DiffSource.js';

/**
 * FastCheck — o defeito barato aparece na etapa `code`, não na auditoria (keep quality left).
 *
 * Ao fim do `ai build code`, roda o que o alvo declarou em `verification.fastCheck`, SÓ nos
 * arquivos que a demanda mudou: tipo, lint e teste relacionado, mais os portões baratos.
 *
 * Erro da base não reprova:
 *   - typecheck/lint de projeto inteiro: só conta erro em LINHA alterada pela demanda (arquivo
 *     grande traz erro antigo; na HU 70691 o `RegionalTableCourse.vue` tinha 6 erros antigos e a
 *     HU mexeu numa linha só). Saída sem `arquivo(linha` / `arquivo:linha` cai no filtro por arquivo;
 *   - teste: o que falha é reexecutado numa worktree da base (`runOnBaseline`); só reprova o que
 *     a demanda introduziu. Base indisponível = reprova (não presume baseline).
 */

export interface FastCheckRepo {
  typecheck?: string;
  lint?: string;
  test?: string;
  extensions?: string[];
}

export interface FastCheckPolicy {
  enabled: boolean;
  repos: Record<string, FastCheckRepo>;
  maxSeconds: number;
  gates: 'weakened'[];
}

export interface FastCheckProblem {
  repo: string;
  step: 'typecheck' | 'lint' | 'test' | 'weakened' | 'timeout';
  detail: string;
  fix: string;
}

export interface FastCheckResult {
  ok: boolean;
  checkedFiles: number;
  problems: FastCheckProblem[];
  skipped: string[];
}

export type CommandExecutor = (command: string, cwd: string, timeoutMs: number) => Promise<{ ok: boolean; output: string; timedOut: boolean }>;

/** Reexecuta testes na base e devolve os que já falhavam lá (`null` = base indisponível). */
export type BaseRunner = (repoPath: string, files: string[], command: string, timeoutMs: number) => Promise<{ preExisting: string[] } | null>;

const baseRunnerPadrao = (baseBranches: string[]): BaseRunner => async (repoPath, files, command, timeoutMs) => {
  const base = resolveNearestBase(repoPath, baseBranches);
  if (!base) return null;
  const r = await runOnBaseline({ repoPath, baseRef: base.mergeBase, files, command, timeoutMs });
  return r.error ? null : { preExisting: r.preExisting };
};

/**
 * Linhas de erro que caem em linha alterada (`arquivo(12,3)`, `arquivo:12:3`, `arquivo:12`).
 * Erro sem número de linha que cita arquivo do diff também conta (não dá para provar que é antigo).
 */
export function errorsOnChangedLines(output: string, changed: Map<string, Set<number>>): string[] {
  const out: string[] = [];
  for (const bruta of output.split('\n')) {
    const l = bruta.replace(/\\/g, '/');
    for (const [arquivo, linhas] of changed) {
      const i = l.indexOf(arquivo);
      if (i < 0) continue;
      const depois = l.slice(i + arquivo.length);
      const m = /^(?:\((\d+)[,)]|:(\d+))/.exec(depois);
      const linha = m ? Number(m[1] ?? m[2]) : null;
      if (linha === null || linhas.has(linha)) out.push(bruta);
      break;
    }
  }
  return out;
}

const executorPadrao: CommandExecutor = async (command, cwd, timeoutMs) => {
  const r = await execSafe(command, cwd, { timeoutMs });
  return { ok: r.ok, output: `${r.stdout}\n${r.stderr}`, timedOut: r.timedOut };
};

/** Linhas de saída que citam algum arquivo do diff (o erro é da demanda, não da base). */
export function linesAboutFiles(output: string, files: string[]): string[] {
  const nomes = files.map((f) => f.replace(/\\/g, '/'));
  return output
    .split('\n')
    .map((l) => l.replace(/\\/g, '/'))
    .filter((l) => nomes.some((f) => l.includes(f)));
}

function arquivosDeCodigo(files: DiffFile[], extensions?: string[]): string[] {
  return files
    .filter((f) => f.status !== 'deleted')
    .map((f) => f.path)
    .filter((p) => !extensions || extensions.includes(path.extname(p).slice(1)));
}

export async function runFastCheck(input: {
  root: string;
  policy: FastCheckPolicy;
  baseBranches: string[];
  weakened?: WeakenedPolicy;
  /** Restringe aos repos citados (ex.: `--repo` da etapa). */
  only?: string[];
  /** Injetável para teste (sem rodar comando de verdade). */
  exec?: CommandExecutor;
  /** Injetável para teste: diff por repo. */
  diffOf?: (repoPath: string) => DiffFile[];
  /** Injetável para teste: reexecução na base. */
  baseRunner?: BaseRunner;
}): Promise<FastCheckResult> {
  const exec = input.exec ?? executorPadrao;
  const naBase = input.baseRunner ?? baseRunnerPadrao(input.baseBranches);
  const diffOf = input.diffOf ?? ((repoPath: string) => diffAgainstNearestBase(repoPath, input.baseBranches).files);
  const problems: FastCheckProblem[] = [];
  const skipped: string[] = [];
  let checkedFiles = 0;
  const prazo = Date.now() + input.policy.maxSeconds * 1000;

  for (const [repo, cfg] of Object.entries(input.policy.repos)) {
    if (input.only?.length && !input.only.includes(repo)) continue;
    const repoPath = path.isAbsolute(repo) ? repo : path.join(input.root, repo);
    const diff = diffOf(repoPath);
    const arquivos = arquivosDeCodigo(diff, cfg.extensions);
    if (arquivos.length === 0) {
      skipped.push(`${repo}: nenhum arquivo de código no diff`);
      continue;
    }
    checkedFiles += arquivos.length;
    const alteradas = new Map(
      diff.filter((f) => arquivos.includes(f.path)).map((f) => [f.path, new Set(f.added.map((a) => a.line))] as const),
    );

    const passos: { step: 'typecheck' | 'lint' | 'test'; cmd?: string; filtra: boolean }[] = [
      { step: 'typecheck', cmd: cfg.typecheck, filtra: !cfg.typecheck?.includes('{files}') },
      { step: 'lint', cmd: cfg.lint, filtra: !cfg.lint?.includes('{files}') },
      { step: 'test', cmd: cfg.test, filtra: false },
    ];

    for (const p of passos) {
      if (!p.cmd) continue;
      const restante = prazo - Date.now();
      if (restante <= 0) {
        problems.push({ repo, step: 'timeout', detail: `teto de ${input.policy.maxSeconds}s atingido antes de ${p.step}`, fix: 'aumente `verification.fastCheck.maxSeconds` ou rode só nos arquivos alterados' });
        break;
      }
      const comando = p.cmd.replace('{files}', arquivos.join(' '));
      const r = await exec(comando, repoPath, restante);
      if (r.timedOut) {
        problems.push({ repo, step: 'timeout', detail: `${p.step} passou do teto de ${input.policy.maxSeconds}s`, fix: 'restrinja o comando a `{files}` ou aumente `maxSeconds`' });
        break;
      }
      if (r.ok) continue;

      if (p.step === 'test') {
        // Teste que falha é reexecutado na base: só reprova o que a demanda introduziu.
        const falharam = parseFailedTestFiles(r.output);
        if (falharam.length > 0) {
          const base = await naBase(repoPath, falharam, cfg.test!.replace('{files}', '{files}'), Math.max(30_000, prazo - Date.now()));
          if (base) {
            const antigos = new Set(base.preExisting);
            const novos = falharam.filter((f) => !antigos.has(f));
            if (novos.length === 0) {
              skipped.push(`${repo}: test — ${falharam.length} arquivo(s) já falhavam na base: ${falharam.join(', ')}`);
              continue;
            }
            problems.push({
              repo,
              step: 'test',
              detail: `teste(s) que a demanda quebrou: ${novos.join(', ')}${antigos.size ? ` (já falhavam na base: ${[...antigos].join(', ')})` : ''}`,
              fix: `corrija e rode de novo: \`${cfg.test!.replace('{files}', novos.join(' ')).slice(0, 160)}\``,
            });
            continue;
          }
        }
      }

      // Comando de projeto inteiro: só reprova erro em LINHA alterada pela demanda.
      const daDemanda = p.filtra ? errorsOnChangedLines(r.output, alteradas) : r.output.split('\n').filter((l) => l.trim()).slice(-15);
      if (p.filtra && daDemanda.length === 0) {
        skipped.push(`${repo}: ${p.step} falhou só fora das linhas alteradas (base conhecida)`);
        continue;
      }
      problems.push({
        repo,
        step: p.step,
        detail: daDemanda.slice(0, 15).join('\n'),
        fix: `corrija nos arquivos da demanda e rode de novo: \`${comando.slice(0, 160)}\``,
      });
    }

    if (input.policy.gates.includes('weakened') && input.weakened) {
      for (const g of evaluateWeakened({ files: diff.map((f) => ({ ...f, path: `${repo}/${f.path}` })), policy: input.weakened })) {
        problems.push({ repo, step: 'weakened', detail: g.detail, fix: g.fix });
      }
    }
  }

  return { ok: problems.length === 0, checkedFiles, problems, skipped };
}

export function renderFastCheck(r: FastCheckResult): string {
  const l = [r.ok ? `✓ check rápido: ${r.checkedFiles} arquivo(s) do diff ok` : `⛔ check rápido: ${r.problems.length} problema(s)`];
  for (const p of r.problems) {
    l.push(`  - [${p.repo} · ${p.step}] ${p.detail.split('\n')[0]}`);
    for (const extra of p.detail.split('\n').slice(1, 6)) l.push(`      ${extra}`);
    l.push(`      → como corrigir: ${p.fix}`);
  }
  for (const s of r.skipped) l.push(`  · ${s}`);
  return l.join('\n');
}
