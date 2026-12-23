import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * DiffSource — o que a demanda mudou, com o conteúdo das linhas.
 *
 * Os outros leitores de diff do harness devolvem só nomes de arquivo (`--name-only`) ou só
 * números de linha (`ChangedLines`). Os portões que olham o CONTEÚDO (barra afrouxada, check
 * rápido) precisam das linhas adicionadas e removidas, e da árvore de trabalho: a demanda em
 * auditoria costuma estar sem commit (HU 70691 estava só em stage).
 *
 * Genérico: a base vem de padrões do alvo (`develop`, `feature/fe-*`) e vale a mais próxima
 * (menos commits até o HEAD), o mesmo critério da cascata épico → feature → HU.
 */

export interface DiffLine {
  line: number;
  text: string;
}

export interface DiffFile {
  /** Caminho relativo ao repositório (`/` como separador). */
  path: string;
  status: 'added' | 'deleted' | 'modified';
  added: DiffLine[];
  removed: string[];
}

function git(repo: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** Glob simples (`*` não cruza `/`, `**` cruza) → RegExp ancorada. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      const fim = glob.indexOf('}', i);
      re += `(${glob.slice(i + 1, fim).split(',').map((p) => p.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`;
      i = fim;
    } else {
      re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(file: string, globs: string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(file));
}

/**
 * Base mais próxima entre os padrões do alvo. Expande glob em branches locais e remotas
 * (`origin/` é ignorado na comparação) e escolhe a de menor distância até o HEAD.
 */
export function resolveNearestBase(repo: string, patterns: string[]): { ref: string; mergeBase: string } | null {
  let refs: string[] = [];
  try {
    refs = git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])
      .split('\n')
      .map((r) => r.trim())
      .filter((r) => r && !r.endsWith('/HEAD'));
  } catch {
    return null;
  }

  const atual = (() => {
    try {
      return git(repo, ['branch', '--show-current']).trim();
    } catch {
      return '';
    }
  })();

  const candidatos = refs.filter((ref) => {
    const nome = ref.replace(/^origin\//, '');
    if (nome === atual) return false;
    return patterns.some((p) => globToRegExp(p).test(nome));
  });

  let melhor: { ref: string; mergeBase: string; distancia: number } | null = null;
  for (const ref of candidatos) {
    try {
      const mergeBase = git(repo, ['merge-base', ref, 'HEAD']).trim();
      const distancia = Number(git(repo, ['rev-list', '--count', `${mergeBase}..HEAD`]).trim());
      // Remota vence local no empate: é o que os outros veem.
      const melhorQue = !melhor || distancia < melhor.distancia || (distancia === melhor.distancia && ref.startsWith('origin/'));
      if (melhorQue) melhor = { ref, mergeBase, distancia };
    } catch {
      // ref sem histórico comum: ignora
    }
  }

  return melhor ? { ref: melhor.ref, mergeBase: melhor.mergeBase } : null;
}

/** Parse de `git diff -U0` com o conteúdo das linhas. */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let atual: DiffFile | null = null;
  let novaLinha = 0;
  let deOnde = '';

  for (const raw of text.split('\n')) {
    const linha = raw.replace(/\r$/, '');

    if (linha.startsWith('diff --git ')) {
      atual = null;
      deOnde = '';
      continue;
    }
    if (linha.startsWith('--- ')) {
      deOnde = linha.slice(4).trim();
      continue;
    }
    if (linha.startsWith('+++ ')) {
      const para = linha.slice(4).trim();
      const deletado = para === '/dev/null';
      const nome = (deletado ? deOnde : para).replace(/^[ab]\//, '');
      atual = {
        path: nome,
        status: deletado ? 'deleted' : deOnde === '/dev/null' ? 'added' : 'modified',
        added: [],
        removed: [],
      };
      files.push(atual);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(linha);
    if (hunk) {
      novaLinha = Number(hunk[1]);
      continue;
    }
    if (!atual) continue;
    if (linha.startsWith('+')) {
      atual.added.push({ line: novaLinha, text: linha.slice(1) });
      novaLinha++;
    } else if (linha.startsWith('-')) {
      atual.removed.push(linha.slice(1));
    }
  }
  return files;
}

/**
 * Diff da árvore de trabalho (stage e sem stage) contra o merge-base, mais os arquivos novos
 * não rastreados (inteiros como adicionados).
 */
export function readWorkingDiff(repo: string, mergeBase: string): DiffFile[] {
  let files: DiffFile[] = [];
  try {
    files = parseUnifiedDiff(git(repo, ['diff', '-U0', '--no-color', '--no-ext-diff', mergeBase]));
  } catch {
    files = [];
  }

  let novos: string[] = [];
  try {
    novos = git(repo, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  } catch {
    novos = [];
  }

  for (const rel of novos) {
    if (files.some((f) => f.path === rel)) continue;
    const abs = path.join(repo, rel);
    let texto = '';
    try {
      if (fs.statSync(abs).size > 2 * 1024 * 1024) continue;
      texto = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    files.push({
      path: rel,
      status: 'added',
      added: texto.split('\n').map((t, i) => ({ line: i + 1, text: t })),
      removed: [],
    });
  }
  return files;
}

/** Atalho: base mais próxima + diff da árvore de trabalho. */
export function diffAgainstNearestBase(repo: string, patterns: string[]): { base: string | null; files: DiffFile[] } {
  const base = resolveNearestBase(repo, patterns);
  if (!base) return { base: null, files: [] };
  return { base: base.ref, files: readWorkingDiff(repo, base.mergeBase) };
}
