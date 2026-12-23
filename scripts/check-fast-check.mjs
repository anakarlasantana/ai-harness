#!/usr/bin/env node
/**
 * check-fast-check.mjs — o defeito barato aparece na etapa `code`.
 *
 * Executor e diff injetados (nada roda de verdade). Mede: erro de projeto inteiro só reprova se
 * citar arquivo do diff (baseline conhecida não trava a HU); comando com `{files}` reprova se
 * falhar; sem arquivo de código, pula; teto de tempo; portão `weakened` junto. Mutação: o mesmo
 * erro, citando arquivo fora do diff, não reprova.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { runFastCheck, linesAboutFiles, errorsOnChangedLines, renderFastCheck } = await import(path.join(RAIZ, 'dist', 'verify', 'FastCheck.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

const diff = [
  { path: 'src/views/Modal.vue', status: 'modified', added: [{ line: 10, text: "it.skip('x')" }], removed: [] },
  { path: 'README.md', status: 'modified', added: [{ line: 1, text: 'x' }], removed: [] },
  { path: 'src/old.ts', status: 'deleted', added: [], removed: ['x'] },
];
const chamadas = [];
const exec = (respostas) => async (command, cwd) => {
  chamadas.push(command);
  const r = Object.entries(respostas).find(([k]) => command.startsWith(k));
  return r ? r[1] : { ok: true, output: '', timedOut: false };
};
const policy = (repo) => ({ enabled: true, repos: { 'app': repo }, maxSeconds: 60, gates: [] });
const run = (repo, respostas, extra = {}) =>
  runFastCheck({
    root: '/w', policy: { ...policy(repo), ...extra.policy }, baseBranches: ['develop'], exec: exec(respostas),
    diffOf: () => extra.diff ?? diff, weakened: extra.weakened,
    baseRunner: extra.baseRunner ?? (async () => ({ preExisting: [] })),
  });

ok('linesAboutFiles casa caminho', linesAboutFiles('src/views/Modal.vue(3,1): error', ['src/views/Modal.vue']).length === 1);

let r = await run({ typecheck: 'npx vue-tsc --noEmit', extensions: ['ts', 'vue'] }, { 'npx vue-tsc': { ok: false, output: 'src/outro/Antigo.vue(1,1): error TS2322', timedOut: false } });
ok('mutação: erro só fora do diff (baseline) não reprova', r.ok === true, renderFastCheck(r));
ok('registra que pulou por base conhecida', r.skipped.some((s) => /fora das linhas alteradas/.test(s)), JSON.stringify(r.skipped));

r = await run({ typecheck: 'npx vue-tsc --noEmit', extensions: ['ts', 'vue'] }, { 'npx vue-tsc': { ok: false, output: 'src/outro/Antigo.vue(1,1): error\nsrc/views/Modal.vue(12,3): error TS2339', timedOut: false } });
ok('mutação: erro em linha NÃO alterada do arquivo do diff não reprova (caso 70691)', r.ok, renderFastCheck(r));
r = await run({ typecheck: 'npx vue-tsc --noEmit', extensions: ['ts', 'vue'] }, { 'npx vue-tsc': { ok: false, output: 'src/outro/Antigo.vue(1,1): error\nsrc/views/Modal.vue(10,3): error TS2339', timedOut: false } });
ok('erro em linha alterada reprova', !r.ok && r.problems[0].step === 'typecheck' && /Modal\.vue\(10/.test(r.problems[0].detail));
ok('errorsOnChangedLines: formato arquivo:linha', errorsOnChangedLines('src/a.ts:7:1 erro', new Map([['src/a.ts', new Set([7])]])).length === 1);
ok('errorsOnChangedLines: sem linha conta (não prova que é antigo)', errorsOnChangedLines('src/a.ts erro geral', new Map([['src/a.ts', new Set([7])]])).length === 1);
ok('a pendência não traz o erro da base', !/Antigo/.test(r.problems[0].detail));

chamadas.length = 0;
r = await run({ lint: 'npx eslint {files}', extensions: ['ts', 'vue'] }, { 'npx eslint': { ok: false, output: 'erro x', timedOut: false } });
ok('{files} vira só os arquivos de código do diff', chamadas[0] === 'npx eslint src/views/Modal.vue', chamadas[0]);
ok('comando com {files} que falha reprova', !r.ok && r.problems[0].step === 'lint');
ok('toda pendência traz como corrigir', r.problems.every((p) => /rode de novo/.test(p.fix)));

r = await run({ test: 'npx vitest related {files} --run', extensions: ['ts'] }, {}, { diff: [{ path: 'README.md', status: 'modified', added: [], removed: [] }] });
ok('sem arquivo de código: pula, não reprova', r.ok && r.checkedFiles === 0 && r.skipped.length === 1);

const falhaVitest = { ok: false, output: ' FAIL  src/x/antigo.spec.ts > a\n FAIL  src/views/Modal.spec.ts > b', timedOut: false };
r = await run({ test: 'npx vitest related {files} --run', extensions: ['vue'] }, { 'npx vitest': falhaVitest }, { baseRunner: async () => ({ preExisting: ['src/x/antigo.spec.ts'] }) });
ok('teste que já falhava na base não reprova; o introduzido reprova', !r.ok && /Modal\.spec\.ts/.test(r.problems[0].detail) && !/quebrou: src\/x\/antigo/.test(r.problems[0].detail), r.problems[0]?.detail);
r = await run({ test: 'npx vitest related {files} --run', extensions: ['vue'] }, { 'npx vitest': falhaVitest }, { baseRunner: async () => ({ preExisting: ['src/x/antigo.spec.ts', 'src/views/Modal.spec.ts'] }) });
ok('mutação: tudo já falhava na base: não reprova', r.ok && r.skipped.some((x) => /já falhavam na base/.test(x)));
r = await run({ test: 'npx vitest related {files} --run', extensions: ['vue'] }, { 'npx vitest': falhaVitest }, { baseRunner: async () => null });
ok('base indisponível: reprova (não presume baseline)', !r.ok && r.problems[0].step === 'test');

r = await run({ typecheck: 'npx tsc' }, { 'npx tsc': { ok: false, output: '', timedOut: true } });
ok('timeout vira pendência', !r.ok && r.problems[0].step === 'timeout');

const weakened = { addedPatterns: { 'teste pulado': ['\\bit\\.skip\\('] }, removedTestFiles: [], thresholdFiles: [], ignore: [], planShrink: false };
r = await run({ extensions: ['vue'] }, {}, { policy: { gates: ['weakened'] }, weakened });
ok('portão weakened roda junto', !r.ok && r.problems.some((p) => p.step === 'weakened'));
r = await run({ extensions: ['vue'] }, {}, { weakened });
ok('mutação: sem `gates`, weakened não roda', r.ok);

if (falhas.length) { console.error(`\n✗ check:fast-check — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:fast-check');
