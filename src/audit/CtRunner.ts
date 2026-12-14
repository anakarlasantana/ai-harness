import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stripAnsi } from '../core/tokens.js';

/**
 * CtRunner — executa UM caso de teste (CT) usando o que o ALVO declara.
 *
 * PROBLEMA MEDIDO (HU 70154): o harness decidia o veredito, mas não executava
 * nada — dependia de um runner específico do alvo (`audit.budget.command` →
 * `./.kiro/auditoria/harness/rodar <ID>`, que nem existia). Sem execução, o
 * veredito ficava PENDENTE para sempre, e o usuário pedia "continue".
 *
 * REGRA DE GENERICIDADE: o harness não conhece Vitest/Playwright/Next. Ele
 * lê o que o alvo declara e executa:
 *   1. `audit.ctTests[CT]` = string (arquivo) ou `{ repo, test }` (comando exato);
 *   2. `audit.testCommands[repo].command` — com `{ct}`/`{file}` substituídos;
 *   3. `audit.repos[repo].test` — comando base + `--grep CT-xx` (convenção).
 * Não há comando declarado => o caso fica `inconclusivo` com a nota "sem teste
 * automatizado" — honesto, nunca inventa pass.
 */

export interface CtTestDeclaration {
  /** Comando com `{ct}` e/ou `{file}` (o harness substitui). */
  command: string;
  /** Repo onde o comando roda (cwd). */
  repo?: string;
  timeoutMs?: number;
}

export interface RunnerDeclaration {
  /** Mapa CT → arquivo/objeto. */
  ctTests?: Record<string, string | { repo: string; test: string }>;
  /** Por repo: comando template e timeout. */
  testCommands?: Record<string, { command: string; timeoutMs?: number }>;
  /** Por repo: comando base de teste (convenção `--grep`). */
  repos?: Record<string, { test?: string }>;
  /** Repo padrão quando o plano não diz (ex.: o primeiro do mapa). */
  defaultRepo?: string;
}

export interface RunnerCase {
  id: string;
  /** Texto do cenário (para derivar nome de arquivo, quando o alvo não mapeia). */
  title?: string;
  /** Módulo/repo que o plano declara. */
  module?: string;
}

export interface ResolvedCommand {
  command: string;
  repo?: string;
  timeoutMs: number;
  /** Como o comando foi resolvido (para o log/relatório). */
  source: 'ctTests' | 'testCommands' | 'repos.test' | 'none';
}

export interface CtExecutionResult {
  ct: string;
  /** Status do teste executado. */
  status: 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado';
  /** Onde está a prova (saída/arquivo:linha). */
  evidence?: string;
  /** Nota (ex.: "sem teste automatizado"). */
  note?: string;
  /** Código de saída do processo, quando rodou. */
  exitCode?: number | null;
  /** Comando executado, quando houve. */
  command?: string;
  durationMs: number;
}

const DEFAULT_TIMEOUT = 30 * 60 * 1000;

/**
 * Resolve o comando para UM CT a partir do contrato do alvo. Puro.
 * Retorna `source: 'none'` quando o alvo não declarou nada — e o chamador
 * registra `inconclusivo` (nunca presume pass).
 */
export function resolveCtCommand(
  ct: RunnerCase,
  decl: RunnerDeclaration,
): ResolvedCommand {
  const sem = (): ResolvedCommand => ({ command: '', timeoutMs: DEFAULT_TIMEOUT, source: 'none' });

  // 1. mapa explícito CT → teste
  const direto = decl.ctTests?.[ct.id];
  if (typeof direto === 'string') {
    return { command: direto, repo: decl.defaultRepo, timeoutMs: DEFAULT_TIMEOUT, source: 'ctTests' };
  }
  if (direto && typeof direto === 'object') {
    return { command: direto.test, repo: direto.repo, timeoutMs: DEFAULT_TIMEOUT, source: 'ctTests' };
  }

  // 2. testCommands por repo (template com {ct}) — o repo vem do módulo/plano
  const repoDoCaso = repoDoModulo(ct.module, decl);
  const tmpl = repoDoCaso ? decl.testCommands?.[repoDoCaso] : undefined;
  if (repoDoCaso && tmpl) {
    return {
      command: tmpl.command.replace(/\{ct\}/g, ct.id),
      repo: repoDoCaso,
      timeoutMs: tmpl.timeoutMs ?? DEFAULT_TIMEOUT,
      source: 'testCommands',
    };
  }

  // 3. repos.<repo>.test + --grep CT-xx (convenção)
  const base = repoDoCaso ? decl.repos?.[repoDoCaso]?.test : undefined;
  if (repoDoCaso && base) {
    return {
      command: `${base} --grep ${ct.id}`,
      repo: repoDoCaso,
      timeoutMs: DEFAULT_TIMEOUT,
      source: 'repos.test',
    };
  }

  return sem();
}

/** Descobre o repo pelo `module` do plano (casamento por nome do repo no texto). */
export function repoDoModulo(module: string | undefined, decl: RunnerDeclaration): string | undefined {
  if (!module) return decl.defaultRepo;
  const alvos = new Set([
    ...Object.keys(decl.repos ?? {}),
    ...Object.keys(decl.testCommands ?? {}),
  ]);
  for (const r of alvos) if (module.toLowerCase().includes(r.toLowerCase())) return r;
  return decl.defaultRepo;
}

/**
 * Executa o comando de UM CT e interpreta o resultado.
 *
 * - exitCode 0 => `pass` (evidence = trecho da saída);
 * - exitCode != 0 => `fail` (evidence = última parte da saída);
 * - comando ausente => `inconclusivo` com nota "sem teste automatizado";
 * - timeout => `bloqueado-por-dado` (infra) com nota.
 */
export function runCt(
  ct: RunnerCase,
  decl: RunnerDeclaration,
  opts: { cwd: string; baseDir?: string },
): CtExecutionResult {
  const inicio = Date.now();
  const resolvido = resolveCtCommand(ct, decl);

  if (resolvido.source === 'none' || !resolvido.command) {
    return {
      ct: ct.id,
      status: 'inconclusivo',
      note: 'sem teste automatizado declarado para este CT (audit.ctTests / audit.testCommands / audit.repos.<repo>.test)',
      durationMs: Date.now() - inicio,
    };
  }

  const base = opts.baseDir && resolvido.repo ? `${opts.baseDir}/${resolvido.repo}` : '';
  const cwd = base && fs.existsSync(base) ? base : opts.cwd;
  const r = spawnSync('bash', ['-lc', resolvido.command], {
    cwd,
    timeout: resolvido.timeoutMs,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });

  const saida = stripAnsi(`${r.stdout ?? ''}\n${r.stderr ?? ''}`).trim();
  const exitCode = typeof r.status === 'number' ? r.status : null;
  const trecho = saida.split('\n').slice(-12).join('\n').slice(0, 1500);

  if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
    return {
      ct: ct.id,
      status: 'bloqueado-por-dado',
      note: `tempo esgotado (${resolvido.timeoutMs}ms)`,
      evidence: trecho,
      command: resolvido.command,
      exitCode,
      durationMs: Date.now() - inicio,
    };
  }

  if (exitCode === 0) {
    return {
      ct: ct.id,
      status: 'pass',
      evidence: trecho || 'exit 0',
      command: resolvido.command,
      exitCode,
      durationMs: Date.now() - inicio,
    };
  }

  return {
    ct: ct.id,
    status: 'fail',
    evidence: trecho || `exit ${exitCode}`,
    command: resolvido.command,
    exitCode,
    durationMs: Date.now() - inicio,
  };
}
