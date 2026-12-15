#!/usr/bin/env node
/**
 * check-auto-baseline.mjs — o que já falha na base vira KB sozinho (0 crédito);
 * o que só falha no head NÃO vira.
 *
 * PROVA (HU 71356): 19 testes do frontend, 834 erros de vue-tsc e 1 médio do
 * Snyk já falhavam na sprint e foram revalidados do zero (~98 créditos). O
 * `AutoBaseline` compara a saída do head com a da base e grava o KB só do que
 * a base também falha — nunca infere por ausência, nunca grava do diff.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { extractSignatures, classifyAgainstBase, autoCapture } = await import(
  path.join(RAIZ, 'dist', 'memory', 'AutoBaseline.js')
);
const { KnownBaselineStore } = await import(path.join(RAIZ, 'dist', 'memory', 'KnownBaseline.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── extractSignatures: formato real das ferramentas ─────────────────────────
const vitest = `
 FAIL  src/views/regional/updates/courses/CapacitiesCard.spec.ts > edita capacidade
 ❯ src/composables/useAutosave.spec.ts (3 tests | 1 failed)
 Test Files  6 failed | 121 passed (127)
      Tests  19 failed | 4653 passed (4672)
`;
const sigVitest = extractSignatures('test', vitest);
ok('test: extrai os specs que falharam', sigVitest.some((s) => s.key === 'src/views/regional/updates/courses/CapacitiesCard.spec.ts'), JSON.stringify(sigVitest));
ok('test: inclui o ❯ spec', sigVitest.some((s) => s.key === 'src/composables/useAutosave.spec.ts'));

const tsc = `Found 834 errors in 219 files.

src/a.ts(1,1): error TS2339: Property 'x' does not exist on type 'Y'.
`;
const sigTsc = extractSignatures('typecheck', tsc);
ok('typecheck: assinatura por contagem', sigTsc.some((s) => s.key === '834 errors'), JSON.stringify(sigTsc));

const eslint = `✖ 12 problems (3 errors, 9 warnings)\n\nsrc/a.ts\n  1:1  error  Unexpected any  @typescript-eslint/no-explicit-any\n`;
const sigLint = extractSignatures('lint', eslint);
ok('lint: assinatura por contagem', sigLint.some((s) => s.key === '12 problems'), JSON.stringify(sigLint));

const snyk = `Tested 309 dependencies for known issues, found 1 issue, 1 vulnerable path.\n\npdfmake@0.2.23`;
const sigSnyk = extractSignatures('snyk', snyk);
ok('snyk: assinatura por contagem', sigSnyk.some((s) => s.key === '1 issues'));
ok('snyk: assinatura por pacote', sigSnyk.some((s) => s.key === 'pdfmake@0.2.23'));

// ── classifyAgainstBase: head e base com a mesma assinatura = pré-existente ─
const base = ` FAIL  src/views/regional/updates/courses/CapacitiesCard.spec.ts > edita\n      Tests  19 failed\n`;
const classificado = classifyAgainstBase(sigVitest, base, 'test');
ok('classify: o spec que falha na base é pré-existente', classificado.find((c) => c.key.includes('CapacitiesCard'))?.preExisting === true, JSON.stringify(classificado));
ok('classify: o spec que só falha no head NÃO é pré-existente', classificado.find((c) => c.key.includes('useAutosave'))?.preExisting === false, JSON.stringify(classificado));

// ── autoCapture: grava só pré-existente ────────────────────────────────────
const tmp = mkdtempSync(path.join(tmpdir(), 'check-auto-baseline-'));
try {
  const store = new KnownBaselineStore(tmp);
  const expira = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const r = autoCapture({
    store,
    repo: 'sin.frontend',
    ferramenta: 'test',
    classified: classificado,
    escopo: 'sprint-2026-019',
    prova: 'qa-harness/auditorias/71356/laudo.md:1',
    expiraEm: expira,
    maxPerRun: 10,
  });
  ok('autoCapture: gravou 1 (o pré-existente)', r.gravadas.length === 1, JSON.stringify(r));
  ok('autoCapture: ignorou o do head', r.ignoradas.includes('src/composables/useAutosave.spec.ts'));
  ok('autoCapture: KB existe no store', store.all().length === 1);
  ok('autoCapture: KB tem prova', store.all()[0].front.prova === 'qa-harness/auditorias/71356/laudo.md:1');

  // ── diff toca o arquivo do KB: não grava ────────────────────────────────
  const tmp2 = mkdtempSync(path.join(tmpdir(), 'check-auto-baseline-2-'));
  try {
    const store2 = new KnownBaselineStore(tmp2);
    const r2 = autoCapture({
      store: store2,
      repo: 'sin.frontend',
      ferramenta: 'test',
      classified: [{ key: 'src/views/foo.spec.ts', preExisting: true }],
      escopo: 'sprint-2026-019',
      prova: 'x.md:1',
      expiraEm: expira,
      diffFiles: ['src/views/foo.spec.ts'],
    });
    ok('diff toca a assinatura: não grava', r2.gravadas.length === 0 && r2.ignoradas.includes('src/views/foo.spec.ts'), JSON.stringify(r2));
  } finally {
    rmSync(tmp2, { recursive: true, force: true });
  }

  // ── nenhuma pré-existente: não grava nada ───────────────────────────────
  const tmp3 = mkdtempSync(path.join(tmpdir(), 'check-auto-baseline-3-'));
  try {
    const store3 = new KnownBaselineStore(tmp3);
    const r3 = autoCapture({
      store: store3,
      repo: 'sin.frontend',
      ferramenta: 'test',
      classified: [{ key: 'novo.spec.ts', preExisting: false }],
      escopo: 'sprint-2026-019',
      prova: 'x.md:1',
      expiraEm: expira,
    });
    ok('só head (nada na base): não grava', r3.gravadas.length === 0 && store3.all().length === 0);
  } finally {
    rmSync(tmp3, { recursive: true, force: true });
  }

  // ── cap: acima de maxPerRun vira 1 entrada resumo ───────────────────────
  const tmp4 = mkdtempSync(path.join(tmpdir(), 'check-auto-baseline-4-'));
  try {
    const store4 = new KnownBaselineStore(tmp4);
    const many = Array.from({ length: 15 }, (_, i) => ({ key: `src/a${i}.spec.ts`, preExisting: true }));
    const r4 = autoCapture({
      store: store4,
      repo: 'sin.frontend',
      ferramenta: 'test',
      classified: many,
      escopo: 'sprint-2026-019',
      prova: 'x.md:1',
      expiraEm: expira,
      maxPerRun: 10,
    });
    ok('cap: 10 individuais + 1 resumo', r4.gravadas.length === 11 && Boolean(r4.resumo), JSON.stringify({ n: r4.gravadas.length, resumo: r4.resumo }));
    ok('cap: resumo cita as excedentes', store4.all().some((e) => /5 falhas pré-existentes/.test(e.front.match)));
  } finally {
    rmSync(tmp4, { recursive: true, force: true });
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length > 0) {
  console.error(`\ncheck-auto-baseline: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-auto-baseline: tudo ok');
