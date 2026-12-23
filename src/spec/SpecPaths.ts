import path from 'node:path';
import { LocalContextLoader } from '../context/LocalContextLoader.js';

/** Pasta das specs do harness (`<ID>-<slug>/requisito.md`) quando o alvo não declara outra. */
export const DEFAULT_SPEC_DIR = 'spec';

/** Pasta das specs escritas pelo Kiro IDE (`<slug>/requirements.md`, somente leitura para o harness). */
export const KIRO_SPEC_DIR = '.kiro/specs';

/**
 * Pasta das specs do harness, relativa ao alvo.
 *
 * Fonte única: `demands.specDir` do `.harness/context.json`; sem ela vale `spec`.
 * Todo comando que lê ou grava spec do harness passa por aqui — caminho escrito
 * à mão em cada comando foi o que deixou a spec em dois lugares.
 */
export function harnessSpecDirRel(cwd: string): string {
  let declarada: string | undefined;

  try {
    declarada = LocalContextLoader.load(cwd).config.demands?.specDir;
  } catch {
    declarada = undefined;
  }

  const limpa = declarada?.trim().replace(/\/+$/, '');

  return limpa ? limpa : DEFAULT_SPEC_DIR;
}

/** Caminho absoluto da pasta de specs do harness. */
export function harnessSpecDir(cwd: string): string {
  return path.resolve(cwd, harnessSpecDirRel(cwd));
}
