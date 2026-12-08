#!/usr/bin/env node
/**
 * check-audit-helpers.mjs — valida ChangedLines e BaselineCompare.
 * Funções puras com entradas fixas + runOnBaseline num repo git temporário.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = (nome) => import(path.join(RAIZ, 'dist', 'engine', nome));

const { parseChangedLines, filterToChanged, parseEslintJson, parseTscOutput } =
  await dist('ChangedLines.js');
const { parseFailedTestFiles, compareFailures, runOnBaseline } = await dist('BaselineCompare.js');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};
const lista = (s) => JSON.stringify([...s].sort((a, b) => a - b));
const j = (v) => JSON.stringify(v);

// --- parseChangedLines
const diff = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,0 +2,3 @@',
  '+x',
  '@@ -10 +20 @@',
  '+y',
  '@@ -30,2 +40,0 @@',
  '-z',
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -5,1 +5,2 @@',
  'diff --git a/old.ts b/old.ts',
  '--- a/old.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
].join('\n');
const ls = parseChangedLines(diff);
ok('parseChangedLines: hunk com contagem e d omitido', lista(ls.get('src/a.ts') ?? []) === '[2,3,4,20]', lista(ls.get('src/a.ts') ?? []));
ok('parseChangedLines: d=0 não adiciona linhas', !ls.get('src/a.ts')?.has(40));
ok('parseChangedLines: múltiplos arquivos', lista(ls.get('src/b.ts') ?? []) === '[5,6]');
ok('parseChangedLines: arquivo removido ignorado', !ls.has('old.ts'));

// --- filterToChanged
const achados = [
  { file: 'src/a.ts', line: 3, message: 'm1' },
  { file: 'src/a.ts', line: 9, message: 'm2' },
  { file: 'src/c.ts', line: 3, message: 'm3' },
];
ok('filterToChanged: mantém só alterados', j(filterToChanged(achados, ls).map((f) => f.message)) === '["m1"]');

// --- parseEslintJson
const eslint = JSON.stringify([
  { filePath: '/repo/src/a.ts', messages: [{ line: 3, message: 'sem uso', ruleId: 'no-unused-vars' }, { line: 7, message: 'parse', ruleId: null }] },
  { filePath: '/repo/src/b.ts', messages: [] },
]);
const ef = parseEslintJson(eslint, '/repo');
ok('parseEslintJson: caminho relativo e regra', ef.length === 2 && ef[0].file === 'src/a.ts' && ef[0].rule === 'no-unused-vars' && ef[1].rule === undefined, j(ef));
ok('parseEslintJson: JSON inválido => []', parseEslintJson('x', '/repo').length === 0);

// --- parseTscOutput
const tf = parseTscOutput("src/a.ts(12,5): error TS2322: Type 'x' is not assignable.\nruido\nsrc/b.ts(1,1): error TS1005: ';' expected.");
ok('parseTscOutput', tf.length === 2 && tf[0].file === 'src/a.ts' && tf[0].line === 12 && tf[0].rule === 'TS2322' && tf[1].line === 1, j(tf));

// --- parseFailedTestFiles
const saida = [
  '\u001b[31m FAIL \u001b[39m src/a.spec.ts > suite > caso',
  ' FAIL  src/a.spec.ts:12:3',
  ' ❯ src/b.test.ts [ queued ]',
  ' ❯ src/b.test.ts (2 tests | 1 failed)',
  ' ✓ src/ok.spec.ts',
  ' FAIL  src/c.spec.ts [ src/c.spec.ts ]',
].join('\n');
ok('parseFailedTestFiles: ANSI, corte e dedupe', j(parseFailedTestFiles(saida)) === '["src/a.spec.ts","src/b.test.ts","src/c.spec.ts"]', j(parseFailedTestFiles(saida)));

// --- compareFailures
const cmp = compareFailures('main', ['a', 'b'], ['b', 'c']);
ok('compareFailures', j(cmp.introduced) === '["a"]' && j(cmp.preExisting) === '["b"]' && j(cmp.fixed) === '["c"]');

// --- runOnBaseline
// ATENÇÃO: NUNCA use o próprio repositório do harness aqui. `runOnBaseline` faz
// `git worktree add`, e durante o `pre-commit` o `.git/index` está em uso pelo
// git — o worktree falha com "index file open failed: Not a directory" e o
// commit é bloqueado sem motivo real. Por isso tudo roda num repo descartável.
const repo = mkdtempSync(path.join(tmpdir(), 'harness-audit-'));
/**
 * `git` no repo descartável com ambiente LIMPO.
 *
 * Durante o `pre-commit`, o git exporta `GIT_INDEX_FILE` apontando para o index
 * do repositório que está commitando. Herdado, ele faz o `git worktree add`
 * dentro do repo temporário tentar abrir o index do OUTRO repo — e falha com
 * "index file open failed: Not a directory", bloqueando o commit sem motivo
 * real. Aqui o ambiente é isolado: nenhuma variável GIT_* do chamador vaza.
 */
const ambienteLimpo = () => {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
    delete env[k];
  }
  return env;
};
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', env: ambienteLimpo() });
try {
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 't.sh'), 'for f in "$@"; do [ "$f" = a.spec.ts ] && echo " FAIL  a.spec.ts"; done\nexit 1\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');

  // files vazio não abre worktree: só confere que devolve vazio sem erro
  const vazio = await runOnBaseline({ repoPath: repo, baseRef: 'HEAD', files: [], command: 'true' });
  ok('runOnBaseline: files vazio => resultado vazio', vazio.failedOnHead.length === 0 && !vazio.error, vazio.error);

  const r = await runOnBaseline({
    repoPath: repo,
    baseRef: 'HEAD',
    files: ['a.spec.ts', 'novo.spec.ts', 'bad;rm.spec.ts'],
    command: 'bash t.sh {files}',
  });
  ok('runOnBaseline: sem erro', !r.error, r.error);
  ok('runOnBaseline: preExisting/introduced', j(r.preExisting) === '["a.spec.ts"]' && j(r.introduced) === '["novo.spec.ts","bad;rm.spec.ts"]', j(r));
  const wt = git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '));
  ok('runOnBaseline: worktree removido', wt.length === 1, j(wt));
} finally {
  rmSync(repo, { recursive: true, force: true });
}

if (falhas.length) {
  console.error('\nFALHAS:');
  for (const f of falhas) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-helpers: tudo ok');
