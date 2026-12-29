import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * AuditLog — trilha de auditoria separada do monitor (PHASE-01A U2, AUD-013/014).
 *
 * Cada linha é um JSON com `prevHash` encadeado (o hash da linha anterior),
 * permitindo detectar linha removida/reordenada/alterada. Rotação diária em
 * `<HARNESS_HOME>/audit/<projeto>/<AAAA-MM-DD>.jsonl`.
 */

export interface AuditEntry {
  at: string;
  event: string;
  [key: string]: unknown;
}

export interface AppendResult {
  file: string;
  hash: string;
}

/** Hash de uma linha serializada (sem o próprio `hash`). */
export function hashLine(entry: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(entry)).digest('hex');
}

/** Diretório da auditoria de um projeto (`<HARNESS_HOME>/audit/<projeto>`). */
export function auditDir(project: string, home = harnessHome()): string {
  const seguro = project.replace(/[^a-zA-Z0-9._-]/g, '_') || 'projeto';
  return path.join(home, 'audit', seguro);
}

/** Arquivo do dia (`<AAAA-MM-DD>.jsonl`) no diretório de auditoria. */
export function auditFileFor(dir: string, date: Date = new Date()): string {
  const d = date.toISOString().slice(0, 10);
  return path.join(dir, `${d}.jsonl`);
}

/** Anexa uma entrada com `prevHash` encadeado. Tolerante a I/O (nunca lança). */
export function appendAudit(project: string, entry: AuditEntry, home = harnessHome()): AppendResult | null {
  try {
    const dir = auditDir(project, home);
    fs.mkdirSync(dir, { recursive: true });
    const file = auditFileFor(dir);
    const linhas = readLines(file);
    const ultima = linhas.length > 0 ? linhas[linhas.length - 1] : '';
    const prevHash = ultima ? ((JSON.parse(ultima) as { hash?: string }).hash ?? '') : '';
    const linha = { ...entry, prevHash, hash: '' };
    const hash = hashLine(linha);
    linha.hash = hash;
    fs.appendFileSync(file, `${JSON.stringify(linha)}\n`, 'utf8');
    return { file, hash };
  } catch {
    return null;
  }
}

function readLines(file: string): string[] {
  try {
    const txt = fs.readFileSync(file, 'utf8');
    return txt.split('\n').filter((l) => l.trim()).map((l) => l.trim());
  } catch {
    return [];
  }
}

/**
 * Verifica a cadeia de um arquivo de auditoria. Devolve a lista de problemas
 * (vazia = cadeia íntegra). Detecta: linha removida, alterada ou reordenada
 * (prevHash não bate), e hash recalculado inconsistente.
 */
export function verifyAuditFile(file: string): string[] {
  const problemas: string[] = [];
  const linhas = readLines(file);
  let prev = '';
  linhas.forEach((raw, i) => {
    let alvo: Record<string, unknown>;
    try {
      alvo = JSON.parse(raw);
    } catch {
      problemas.push(`linha ${i + 1}: JSON inválido`);
      return;
    }
    if (typeof alvo.hash !== 'string') {
      problemas.push(`linha ${i + 1}: sem hash`);
      return;
    }
    const { hash, ...resto } = alvo;
    const esperado = hashLine({ ...resto, hash: '' });
    if (hash !== esperado) {
      problemas.push(`linha ${i + 1}: hash não confere`);
      return;
    }
    if (resto.prevHash !== prev) {
      problemas.push(`linha ${i + 1}: prevHash quebrado (esperado ${prev.slice(0, 8)}, veio ${String(resto.prevHash).slice(0, 8)})`);
    }
    prev = hash;
  });
  return problemas;
}

function harnessHome(): string {
  const env = process.env.HARNESS_HOME?.trim();
  if (env) return path.resolve(env);
  return path.join(os.homedir(), '.harness');
}
