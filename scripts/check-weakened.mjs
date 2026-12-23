#!/usr/bin/env node
/**
 * check-weakened.mjs — o diff não pode desligar o que reprova.
 *
 * Mede com git REAL (repo temporário): base mais próxima, diff da árvore de trabalho (stage,
 * sem stage e arquivo novo) e o `WeakenedBar`. Mutação: remover `it.skip` (melhora) não reprova;
 * a mesma linha ADICIONADA reprova; `ignore` e dispensa com motivo liberam; sem motivo, não.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseUnifiedDiff, globToRegExp, resolveNearestBase, readWorkingDiff } = await import(path.join(RAIZ, 'dist', 'verify', 'DiffSource.js'));
const { evaluateWeakened } = await import(path.join(RAIZ, 'dist', 'audit', 'WeakenedBar.js'));
const { evaluateGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

// ── globs ──
ok('glob ** cruza pasta', globToRegExp('**/*.spec.ts').test('src/a/b/x.spec.ts'));
ok('glob * não cruza pasta', !globToRegExp('src/*.ts').test('src/a/x.ts'));
ok('glob {a,b}', globToRegExp('vitest.config.{ts,js}').test('vitest.config.js'));
ok('glob ** na raiz', globToRegExp('**/*.spec.ts').test('x.spec.ts'));

// ── parse ──
const diff = [
  'diff --git a/src/a.spec.ts b/src/a.spec.ts',
  '--- a/src/a.spec.ts', '+++ b/src/a.spec.ts',
  '@@ -3,0 +4,2 @@', "+  it.skip('x', () => {})", '+  ok()',
  '@@ -10 +11,0 @@', "-  it.only('y')",
  'diff --git a/src/b.spec.ts b/src/b.spec.ts', '--- a/src/b.spec.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-x',
].join('\n');
const files = parseUnifiedDiff(diff);
ok('parse: 2 arquivos', files.length === 2, JSON.stringify(files.map((f) => f.path)));
ok('parse: linha nova com número', files[0].added[0].line === 4 && files[0].added[1].line === 5);
ok('parse: removida guardada', files[0].removed[0].includes('it.only'));
ok('parse: arquivo apagado', files[1].status === 'deleted' && files[1].path === 'src/b.spec.ts');

// ── política ──
const policy = {
  addedPatterns: { 'teste pulado': ['\\b(it|test|describe)\\.(skip|only)\\('], 'lint desligado': ['eslint-disable', '@ts-ignore'] },
  removedTestFiles: ['**/*.spec.ts'],
  thresholdFiles: ['**/vitest.config.*'],
  ignore: ['**/fixtures/**'],
  planShrink: true,
};
const gaps = evaluateWeakened({ files, policy });
ok('it.skip ADICIONADO reprova', gaps.some((g) => /teste pulado/.test(g.detail) && /a\.spec\.ts:4/.test(g.detail)));
ok('mutação: it.only REMOVIDO não reprova', !gaps.some((g) => /it\.only/.test(g.detail)));
ok('teste apagado reprova', gaps.some((g) => /apagado/.test(g.detail)));
ok('toda pendência traz como corrigir', gaps.every((g) => g.fix && g.fix.length > 10));
ok('ignore libera', evaluateWeakened({ files: [{ path: 'src/fixtures/x.spec.ts', status: 'modified', added: [{ line: 1, text: "it.skip('a')" }], removed: [] }], policy }).length === 0);
ok('threshold alterado exige n/a', evaluateWeakened({ files: [{ path: 'vitest.config.ts', status: 'modified', added: [{ line: 3, text: 'lines: 50' }], removed: ['lines: 80'] }], policy }).length === 1);
ok('plano encolheu reprova', evaluateWeakened({ files: [], policy, plan: { previous: ['CT-001', 'CT-002'], current: ['CT-001'] } }).some((g) => g.subject === 'weakened:CT-002'));
ok('plano igual não reprova', evaluateWeakened({ files: [], policy, plan: { previous: ['CT-001'], current: ['CT-001', 'CT-003'] } }).length === 0);
ok('desligado não mede plano', evaluateWeakened({ files: [], policy: { ...policy, planShrink: false }, plan: { previous: ['CT-9'], current: [] } }).length === 0);
let lancou = false;
try { evaluateWeakened({ files, policy: { ...policy, addedPatterns: { x: ['('] } } }); } catch { lancou = true; }
ok('regex inválida falha alto (não some em silêncio)', lancou);

// ── portão ──
const matrix = { totalCaptures: 0, gaps: [], captures: [], inspected: 0 };
const base = { plan: null, laudo: '', matrix, reportedCases: [], requiredSections: [], executed: false, uiCases: [], waived: [] };
const noPortao = (extra) => evaluateGate({ ...base, ...extra }).gaps.filter((g) => g.kind === 'weakened');
const w = [{ subject: 'weakened:sin.frontend/src/a.spec.ts', detail: 'x', fix: 'y' }];
ok('portão: pendência weakened', noPortao({ weakenedGaps: w }).length === 1);
ok('portão: dispensa com motivo vale', noPortao({ weakenedGaps: w, waived: [{ item: 'weakened:sin.frontend/src/a.spec.ts', reason: 'teste instável registrado na baseline' }] }).length === 0);
ok('portão: dispensa de outro item não vale', noPortao({ weakenedGaps: w, waived: [{ item: 'weakened:outro.ts', reason: 'x' }] }).length === 1);

// ── git real ──
const repo = mkdtempSync(path.join(os.tmpdir(), 'weak-'));
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
g('init', '-q', '-b', 'develop'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
mkdirSync(path.join(repo, 'src'));
writeFileSync(path.join(repo, 'src', 'a.spec.ts'), "it('a', () => {})\n");
g('add', '.'); g('commit', '-q', '-m', 'base');
g('checkout', '-q', '-b', 'feature/fe-1'); writeFileSync(path.join(repo, 'src', 'b.ts'), 'x\n'); g('add', '.'); g('commit', '-q', '-m', 'fe');
g('checkout', '-q', '-b', 'feature/99');
writeFileSync(path.join(repo, 'src', 'a.spec.ts'), "it.skip('a', () => {})\n"); g('add', 'src/a.spec.ts');  // em stage, sem commit
writeFileSync(path.join(repo, 'src', 'novo.spec.ts'), "// eslint-disable\nit('n')\n");               // não rastreado
const b = resolveNearestBase(repo, ['develop', 'feature/fe-*']);
ok('base mais próxima é a feature, não a develop', b?.ref === 'feature/fe-1', b?.ref);
const real = readWorkingDiff(repo, b.mergeBase);
ok('diff inclui o que está só em stage', real.some((f) => f.path === 'src/a.spec.ts' && f.added.some((l) => l.text.includes('it.skip'))));
ok('diff inclui arquivo novo não rastreado', real.some((f) => f.path === 'src/novo.spec.ts' && f.status === 'added'));
const gReal = evaluateWeakened({ files: real, policy });
ok('git real: skip em stage e eslint-disable novo reprovam', gReal.length === 2, JSON.stringify(gReal.map((x) => x.detail)));
ok('sem padrão de base: null', resolveNearestBase(repo, ['nao-existe/*']) === null);
rmSync(repo, { recursive: true, force: true });

if (falhas.length) { console.error(`\n✗ check:weakened — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:weakened');
