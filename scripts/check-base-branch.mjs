#!/usr/bin/env node
/**
 * check-base-branch.mjs — exercita `dist/engine/BaseBranchCheck` num repo git temporário.
 *
 * Cobre: glob, ordenação natural, ahead/behind, containsTip, closest,
 * status 'behind' e 'conflicts', e garante que a árvore de trabalho não muda.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { checkBaseBranches, globToRegExp, naturalSortDesc } = await import(
  path.join(RAIZ, 'dist', 'engine', 'BaseBranchCheck.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const repo = mkdtempSync(path.join(tmpdir(), 'harness-base-'));
const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: undefined, GIT_COMMITTER_DATE: undefined },
  });
const commit = (arquivo, conteudo, msg) => {
  writeFileSync(path.join(repo, arquivo), conteudo);
  git('add', arquivo);
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg);
};

try {
  // glob e ordenação (funções puras)
  const re = globToRegExp('feature/sprint-*');
  ok('globToRegExp casa prefixo', re.test('feature/sprint-2026-019'));
  ok('globToRegExp rejeita outro prefixo', !re.test('feature/x') && !re.test('xfeature/sprint-1'));
  ok('globToRegExp escapa ponto', !globToRegExp('a.b').test('axb'));
  ok(
    'naturalSortDesc ordena decrescente',
    naturalSortDesc(['s-2026-018', 's-2026-019', 's-2026-009']).join() === 's-2026-019,s-2026-018,s-2026-009',
  );
  ok('naturalSortDesc compara números', naturalSortDesc(['v2', 'v10']).join() === 'v10,v2');

  git('init', '-q', '-b', 'main');
  commit('a.txt', 'a\n', 'm1');
  commit('b.txt', 'b\n', 'm2');
  git('branch', 'feature/sprint-2026-018');
  git('branch', 'feature/sprint-2026-019');
  git('checkout', '-q', 'feature/sprint-2026-019');
  commit('s19.txt', 's19\n', 's19-1');
  git('checkout', '-q', '-b', 'feature/x');
  commit('x.txt', 'x\n', 'x1');
  git('checkout', '-q', 'feature/sprint-2026-019');
  commit('s19b.txt', 's19b\n', 's19-2');
  // caso de conflito: mesmo arquivo alterado nas duas
  git('checkout', '-q', '-b', 'base-c', 'main');
  commit('shared.txt', 'base\n', 'c-base');
  git('checkout', '-q', '-b', 'feature/c');
  commit('shared.txt', 'feature\n', 'c-feature');
  git('checkout', '-q', 'base-c');
  commit('shared.txt', 'outra\n', 'c-other');
  git('checkout', '-q', 'feature/x');

  const antes = git('status', '--porcelain') + git('rev-parse', 'HEAD') + readFileSync(path.join(repo, 'x.txt'), 'utf8');
  const idxAntes = git('ls-files', '-s');

  const r = await checkBaseBranches(repo, 'feature/x', ['main', 'feature/sprint-*']);
  const por = (ref) => r.candidates.find((c) => c.ref === ref);
  const c19 = por('feature/sprint-2026-019');
  const c18 = por('feature/sprint-2026-018');
  ok('candidatos ignoram a própria branch', r.candidates.every((c) => c.ref !== 'feature/x'));
  ok('019 antes de 018 na lista', r.candidates.map((c) => c.ref).indexOf('feature/sprint-2026-019') <
    r.candidates.map((c) => c.ref).indexOf('feature/sprint-2026-018'));
  ok('ahead da 019 = 1', c19?.ahead === 1, String(c19?.ahead));
  ok('behind da 019 = 1', c19?.behind === 1, String(c19?.behind));
  ok('ahead da 018 = 2', c18?.ahead === 2, String(c18?.ahead));
  ok('behind da 018 = 0', c18?.behind === 0, String(c18?.behind));
  ok('containsTip da 018 verdadeiro', c18?.containsTip === true);
  ok('containsTip da 019 falso', c19?.containsTip === false);
  ok('mergeBaseDate é ISO', /^\d{4}-\d{2}-\d{2}T/.test(c19?.mergeBaseDate ?? ''));
  ok('sem conflito na 019', Array.isArray(c19?.conflicts) && c19.conflicts.length === 0);
  ok('closest é a 019 (menor ahead)', r.closest === 'feature/sprint-2026-019', String(r.closest));
  ok("status 'behind'", r.status === 'behind', r.status);

  const limit = await checkBaseBranches(repo, 'feature/x', ['feature/sprint-*'], { maxPerPattern: 1 });
  ok('maxPerPattern=1 mantém só a 019', limit.candidates.length === 1 && limit.closest === 'feature/sprint-2026-019');

  const rc = await checkBaseBranches(repo, 'feature/c', ['base-c']);
  ok("status 'conflicts'", rc.status === 'conflicts', rc.status);
  ok('lista shared.txt como conflito', rc.candidates[0]?.conflicts?.includes('shared.txt') === true,
    JSON.stringify(rc.candidates[0]?.conflicts));

  const vazio = await checkBaseBranches(repo, 'feature/x', ['nao-existe']);
  ok("sem candidatos => 'unknown' e closest null", vazio.status === 'unknown' && vazio.closest === null);

  const depois = git('status', '--porcelain') + git('rev-parse', 'HEAD') + readFileSync(path.join(repo, 'x.txt'), 'utf8');
  ok('árvore de trabalho inalterada', antes === depois);
  ok('index inalterado', idxAntes === git('ls-files', '-s'));
} finally {
  rmSync(repo, { recursive: true, force: true });
}

if (falhas.length > 0) {
  console.error(`  FAIL base-branch (${falhas.length}):`);
  for (const f of falhas) console.error(`       - ${f}`);
  process.exit(1);
}

console.log('  ok   base-branch: ahead/behind, conflitos e imutabilidade conferidos');
