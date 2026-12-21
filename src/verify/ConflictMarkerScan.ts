import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * ConflictMarkerScan — marcador de conflito no que vai ser entregue.
 *
 * POR QUE existe: na validação da US 70691 (21/12/2026) o código estava com
 * marcadores de `git stash pop` aninhados (`<<<<<<< Updated upstream`) em três
 * arquivos staged, e o plano dizia "todas as tarefas concluídas". O vitest
 * acusou erro de sintaxe; nada no harness barrava antes. Um marcador em arquivo
 * alterado é falha objetiva e barata de detectar: vira portão, não aviso.
 *
 * Genérico: os repositórios vêm do contrato do alvo (`repos.<nome>.path`) mais
 * o próprio cwd; só olha arquivos alterados (staged, não staged e não rastreados).
 */

export interface ConflictHit {
  repo: string;
  file: string;
  line: number;
  marker: string;
}

/** Marcador no início da linha: `<<<<<<< `, `>>>>>>> ` ou `=======` sozinho. */
const RE_MARCADOR = /^(<{7}|>{7})(?: .*)?$|^={7}$/;

function git(dir: string, args: string[]): string[] {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 20_000 });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

function ehRepoGit(dir: string): boolean {
  return git(dir, ['rev-parse', '--is-inside-work-tree'])[0] === 'true';
}

/** Arquivos alterados de um repositório git (relativos à raiz do repo). */
export function changedFiles(dir: string): string[] {
  if (!ehRepoGit(dir)) return [];
  const raiz = git(dir, ['rev-parse', '--show-toplevel'])[0] ?? dir;
  const nomes = new Set([
    ...git(raiz, ['diff', '--name-only']),
    ...git(raiz, ['diff', '--name-only', '--cached']),
    ...git(raiz, ['ls-files', '--others', '--exclude-standard']),
  ]);
  return [...nomes].filter((f) => fs.existsSync(path.join(raiz, f)));
}

/** Marcadores de conflito nos arquivos alterados de um repositório. */
export function scanRepo(dir: string, nome = path.basename(dir)): ConflictHit[] {
  if (!ehRepoGit(dir)) return [];
  const raiz = git(dir, ['rev-parse', '--show-toplevel'])[0] ?? dir;
  const achados: ConflictHit[] = [];
  for (const arquivo of changedFiles(raiz)) {
    const abs = path.join(raiz, arquivo);
    let texto: string;
    try {
      if (fs.statSync(abs).size > 2_000_000) continue;
      texto = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (texto.includes('\u0000')) continue; // binário
    const doArquivo: ConflictHit[] = [];
    texto.split('\n').forEach((linha, i) => {
      if (RE_MARCADOR.test(linha)) doArquivo.push({ repo: nome, file: arquivo, line: i + 1, marker: linha.slice(0, 40) });
    });
    // `=======` sozinho também é sublinhado de título em Markdown: só conta
    // quando o arquivo tem um marcador de abertura ou fechamento.
    if (doArquivo.some((h) => /^[<>]/.test(h.marker))) achados.push(...doArquivo);
  }
  return achados;
}

/** Repositórios a varrer: o cwd e os `repos.<nome>.path` do contrato. */
export function reposToScan(cwd: string, repos: Record<string, unknown> = {}): { nome: string; dir: string }[] {
  const lista = new Map<string, string>();
  for (const [nome, cfg] of Object.entries(repos)) {
    const p = (cfg as { path?: unknown } | null)?.path;
    const dir = typeof p === 'string' ? (path.isAbsolute(p) ? p : path.join(cwd, p)) : path.join(cwd, nome);
    if (fs.existsSync(dir)) lista.set(path.resolve(dir), nome);
  }
  if (!lista.has(path.resolve(cwd))) lista.set(path.resolve(cwd), path.basename(cwd));
  return [...lista].map(([dir, nome]) => ({ nome, dir }));
}

export function scanConflictMarkers(cwd: string, repos: Record<string, unknown> = {}): ConflictHit[] {
  return reposToScan(cwd, repos).flatMap(({ nome, dir }) => scanRepo(dir, nome));
}

/** Resumo por arquivo para mensagem de CLI. */
export function describeHits(hits: ConflictHit[]): string[] {
  const porArquivo = new Map<string, number[]>();
  for (const h of hits) {
    const chave = `${h.repo}/${h.file}`;
    porArquivo.set(chave, [...(porArquivo.get(chave) ?? []), h.line]);
  }
  return [...porArquivo].map(([arquivo, linhas]) => `${arquivo}: linha(s) ${linhas.slice(0, 6).join(', ')}${linhas.length > 6 ? '…' : ''}`);
}
