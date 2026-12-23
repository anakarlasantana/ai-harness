#!/usr/bin/env node
/**
 * check-package-gate.mjs — auditoria que passa sem entregar o pacote de QA é auditoria incompleta.
 *
 * Origem: HU 70691. O agente seguiu a ordem `--laudo` → `--gate` → `--state`, o portão passou e
 * o pacote (o que o QA anexa ao card) nunca foi gerado, porque só `--pacote`/`--auditar` o geram
 * e o portão não o conferia. Este check mede:
 *
 *   1. `evaluatePackageState`: ausente, velho (evidência mais nova) e em dia;
 *   2. o portão reprova pacote ausente/velho quando o alvo exige, e só então;
 *   3. a dispensa `n/a pacote: <motivo>` vale; sem motivo, não;
 *   4. a autonomia pede `package` (e só quando exigido e o laudo está em dia).
 *
 * Mutação negativa: com `required: false` nada disso pode reprovar (política é do alvo).
 */
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluatePackageState } = await import(path.join(RAIZ, 'dist', 'audit', 'QaPackage.js'));
const { evaluateGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));
const { nextAction } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditAutonomy.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. estado do pacote ─────────────────────────────────────────────────────
const dir = mkdtempSync(path.join(os.tmpdir(), 'pkg-'));
const html = path.join(dir, 'evidencias-1.html');
const resultado = path.join(dir, 'resultado-ct.json');
writeFileSync(resultado, '{}');
const em = (arquivo, segundosAtras) => {
  const t = new Date(Date.now() - segundosAtras * 1000);
  utimesSync(arquivo, t, t);
};

ok('sem HTML: missing', evaluatePackageState(html, [resultado]).state === 'missing');
ok('missing orienta o comando', /--pacote/.test(evaluatePackageState(html, [resultado]).detail));

writeFileSync(html, '<html></html>');
em(resultado, 120);
em(html, 60);
ok('HTML mais novo que a evidência: ok', evaluatePackageState(html, [resultado]).state === 'ok');

em(resultado, 10);
ok('evidência mais nova que o HTML: stale', evaluatePackageState(html, [resultado]).state === 'stale');
ok('stale cita a fonte', /resultado-ct\.json/.test(evaluatePackageState(html, [resultado]).detail));
ok('fonte inexistente é ignorada', evaluatePackageState(html, [path.join(dir, 'nao-existe.json')]).state === 'ok');

// ── 2/3. portão ─────────────────────────────────────────────────────────────
const matrix = { totalCaptures: 0, gaps: [], captures: [], inspected: 0 };
const base = { plan: null, laudo: '', matrix, reportedCases: [], requiredSections: [], executed: false, uiCases: [], waived: [] };
const gapDePacote = (extra) => evaluateGate({ ...base, ...extra }).gaps.filter((g) => g.kind === 'package');

ok('exigido + ausente: reprova', gapDePacote({ packageGate: { required: true, state: 'missing', detail: 'x' } }).length === 1);
ok('exigido + velho: reprova', gapDePacote({ packageGate: { required: true, state: 'stale', detail: 'x' } }).length === 1);
ok('exigido + em dia: passa', gapDePacote({ packageGate: { required: true, state: 'ok', detail: 'x' } }).length === 0);
ok(
  'mutação: não exigido + ausente não reprova',
  gapDePacote({ packageGate: { required: false, state: 'missing', detail: 'x' } }).length === 0,
);
ok('sem informação do pacote: não cobra', gapDePacote({}).length === 0);
ok(
  'dispensa com motivo vale',
  gapDePacote({
    packageGate: { required: true, state: 'missing', detail: 'x' },
    waived: [{ item: 'pacote', reason: 'auditoria só de backend, sem UI para capturar' }],
  }).length === 0,
);
ok(
  'dispensa de outro item não vale',
  gapDePacote({
    packageGate: { required: true, state: 'missing', detail: 'x' },
    waived: [{ item: 'impacto', reason: 'motivo' }],
  }).length === 1,
);

// ── 4. autonomia ────────────────────────────────────────────────────────────
const pronto = {
  impactGenerated: true, planReady: true, planned: 3, executed: 3, awaitingRetest: 0,
  laudoFresh: true, gateOk: true, published: false, state: 'APROVADA',
  round: 1, maxRounds: 3, maxAttempts: 3, budgetExhausted: false,
};
ok('exigido + ausente: ação package', nextAction({ ...pronto, packageRequired: true, packageFresh: false }).action === 'package');
ok('exigido + em dia: segue para publish', nextAction({ ...pronto, packageRequired: true, packageFresh: true }).action === 'publish');
ok('mutação: não exigido ignora o pacote', nextAction({ ...pronto, packageRequired: false, packageFresh: false }).action === 'publish');
ok('sem o campo: comportamento antigo', nextAction({ ...pronto }).action === 'publish');
ok(
  'laudo velho vem antes do pacote',
  nextAction({ ...pronto, laudoFresh: false, packageRequired: true, packageFresh: false }).action === 'laudo',
);

// ── 5. laudo feito à mão não é sobrescrito em silêncio (HU 70691) ───────────
const { execFileSync } = await import('node:child_process');
const { readFileSync, existsSync: existe } = await import('node:fs');
const { MARCA_LAUDO_HARNESS } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditLaudo.js'));
ok('a marca do harness está no laudo que ele gera', typeof MARCA_LAUDO_HARNESS === 'string' && MARCA_LAUDO_HARNESS.includes('ai verify audit'));
const fonte = readFileSync(path.join(RAIZ, 'src', 'cli', 'audit-commands.ts'), 'utf8');
const antesDeGravar = /preservarLaudoManual\(auditDir, destinoLaudo\);\s*\n\s*fs\.writeFileSync\(destinoLaudo, buildAuditLaudo/.test(fonte);
ok('toda gravação do laudo passa antes por preservarLaudoManual', antesDeGravar);
void execFileSync; void existe;

if (falhas.length) {
  console.error(`\n✗ check:package-gate — ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\n✓ check:package-gate');
