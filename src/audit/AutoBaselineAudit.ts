import path from 'node:path';
import { log } from '../core/logger.js';
import { autoCapture, classifyAgainstBase, extractSignatures } from '../memory/AutoBaseline.js';
import { KnownBaselineStore, type BaselineTool } from '../memory/KnownBaseline.js';
import { runOnBaseline } from '../engine/BaselineCompare.js';
import { execFileSync } from 'node:child_process';

/**
 * AutoBaselineAudit — o passo 2.1 do `ai verify audit`.
 *
 * Depois do comando de teste/verificação rodar no head, compara a SAÍDA com a
 * mesma saída na worktree da base (sprint). O que falha nos dois vira KB
 * automaticamente; o que só falha no head é defeito do diff (não vira KB).
 *
 * 0 crédito: nada aqui chama modelo. O provider/modelo do projeto não entra
 * nesta camada — a decisão é comparação de texto.
 *
 * Honestidade:
 *   - `base` indisponível (worktree falhou / sem `baselineTest`) → NÃO grava
 *     e reporta; nunca infere "é da base".
 *   - ferramenta desconhecida → não grava.
 */

export interface AutoBaselineRunInput {
  /** Raiz do workspace (onde mora `.harness/`). */
  root: string;
  repoPath: string;
  repo: string;
  ferramenta: BaselineTool;
  /** Saída real do comando no head. */
  output: string;
  /** Comando a rodar na base (ex.: `npx vitest run {files}`); null = não compara. */
  baselineCommand: string | null;
  /** Branch/ref da base (sprint). */
  baseRef: string;
  /** `arquivo:linha` da prova (ex.: `qa-harness/auditorias/<id>/laudo.md:1`). */
  prova: string;
  expiraEm: string;
  /** Arquivos do diff (para invalidar KB tocado). */
  diffFiles?: string[];
  escopo?: string;
  maxPerRun?: number;
  /** Só para teste: injeta o runner da base. */
  runBase?: (opts: { repoPath: string; baseRef: string; files: string[]; command: string }) => Promise<string>;
}

export interface AutoBaselineRunResult {
  gravadas: string[];
  ignoradas: string[];
  resumo?: string;
  /** Motivo de não ter rodado/comparado (quando aplicável). */
  motivo?: string;
}

/** Arquivos do diff contra a base (`git diff --name-only base...HEAD`). */
export function listDiffFiles(repoPath: string, baseRef: string): string[] {
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
      cwd: repoPath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Executa o auto-baseline: extrai assinaturas do head, roda na base e grava
 * o que for pré-existente.
 *
 * `runBase` (opcional) substitui o `runOnBaseline` real — devolve a saída da
 * base. Sem ele, usa `runOnBaseline` com a worktree da base.
 */
export async function runAutoBaseline(input: AutoBaselineRunInput): Promise<AutoBaselineRunResult> {
  const headItems = extractSignatures(input.ferramenta, input.output);
  if (headItems.length === 0) {
    return { gravadas: [], ignoradas: [], motivo: 'sem assinatura extraível na saída (não grava)' };
  }
  if (!input.baselineCommand) {
    return { gravadas: [], ignoradas: headItems.map((i) => i.key), motivo: 'sem comando de base (baselineTest)' };
  }

  let baseOutput = '';
  try {
    if (input.runBase) {
      baseOutput = await input.runBase({
        repoPath: input.repoPath,
        baseRef: input.baseRef,
        files: input.diffFiles ?? [],
        command: input.baselineCommand,
      });
    } else {
      const r = await runOnBaseline({
        repoPath: input.repoPath,
        baseRef: input.baseRef,
        files: input.diffFiles ?? [],
        command: input.baselineCommand,
      });
      if (r.error) {
        return {
          gravadas: [],
          ignoradas: headItems.map((i) => i.key),
          motivo: `base indisponível: ${r.error}`,
        };
      }
      // `runOnBaseline` devolve listas de arquivos; reconstruímos a "saída" a
      // partir das falhas da base (preExisting) para reusar o classificador.
      baseOutput = r.preExisting.join('\n');
    }
  } catch (err) {
    return {
      gravadas: [],
      ignoradas: headItems.map((i) => i.key),
      motivo: `base indisponível: ${(err as Error).message}`,
    };
  }

  // O classificador casa assinatura a assinatura contra a saída da base.
  // Quando `baseOutput` veio de `runOnBaseline`, ele já é a lista de specs que
  // falharam na base — extair de novo é coerente (specs → mesma key).
  const classified = classifyAgainstBase(headItems, baseOutput, input.ferramenta);
  const store = new KnownBaselineStore(input.root);
  const result = autoCapture({
    store,
    repo: input.repo,
    ferramenta: input.ferramenta,
    classified,
    escopo: input.escopo ?? input.baseRef,
    prova: input.prova,
    expiraEm: input.expiraEm,
    diffFiles: input.diffFiles ?? [],
    maxPerRun: input.maxPerRun,
  });

  if (result.gravadas.length > 0) {
    log.info(`  auto-baseline (${input.repo} ${input.ferramenta}): ${result.gravadas.length} condição(ões) pré-existente(s) gravada(s) → ${result.gravadas.join(', ')}`);
  }
  return result;
}

/** `YYYY-MM-DD` daqui a N dias (para `expira_em`). */
export function expiraEmDias(dias: number, agora = new Date()): string {
  return new Date(agora.getTime() + dias * 86_400_000).toISOString().slice(0, 10);
}

/** `prova` default: o laudo da auditoria na linha 1 (ou o caminho da auditoria). */
export function provaPadrao(auditDirRelativa: string): string {
  return path.join(auditDirRelativa, 'laudo.md').replace(/\\/g, '/') + ':1';
}
