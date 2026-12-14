#!/usr/bin/env node
/**
 * check-ct-runner.mjs — o harness executa o CT com o comando que o ALVO declara.
 *
 * Prova (genérico: o harness não conhece Vitest/Playwright):
 *  1. `ctTests` string → comando exato do CT;
 *  2. `testCommands[repo]` com `{ct}` → substitui o CT;
 *  3. `repos[repo].test` → comando base + `--grep CT-xx`;
 *  4. nada declarado → `inconclusivo` (nunca presume pass);
 *  5. execução real: comando que passa => pass; que falha => fail (com saída);
 *  6. timeout => bloqueado-por-dado.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = await import(path.join(RAIZ, 'dist', 'audit', 'CtRunner.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── resolução de comando (puro) ────────────────────────────────────────────
const ct = { id: 'CT-01', module: 'sin.frontend' };
const r1 = R.resolveCtCommand(ct, { ctTests: { 'CT-01': 'npx vitest run foo.spec.ts' } });
ok('ctTests string → comando exato', r1.source === 'ctTests' && r1.command === 'npx vitest run foo.spec.ts', JSON.stringify(r1));

const r2 = R.resolveCtCommand(ct, { testCommands: { 'sin.frontend': { command: 'npx vitest run --grep {ct}' } } });
ok('testCommands com {ct} substitui', r2.source === 'testCommands' && r2.command === 'npx vitest run --grep CT-01', JSON.stringify(r2));

const r3 = R.resolveCtCommand(ct, { repos: { 'sin.frontend': { test: 'npx vitest run' } }, defaultRepo: 'sin.frontend' });
ok('repos.test vira base + --grep CT', r3.source === 'repos.test' && r3.command === 'npx vitest run --grep CT-01', JSON.stringify(r3));

const r4 = R.resolveCtCommand(ct, {});
ok('nada declarado → source none', r4.source === 'none');

// ── execução real (comandos shell triviais) ───────────────────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-ctrun-'));
const pass = R.runCt({ id: 'CT-01' }, { ctTests: { 'CT-01': 'echo "teste ok"' } }, { cwd: ws });
ok('comando exit 0 → pass', pass.status === 'pass', pass.status);
ok('pass tem evidência', Boolean(pass.evidence), String(pass.evidence));

const fail = R.runCt({ id: 'CT-02' }, { ctTests: { 'CT-02': 'echo "AssertionError: esperado 1"; exit 1' } }, { cwd: ws });
ok('comando exit 1 → fail', fail.status === 'fail', fail.status);
ok('fail guarda a saída', /AssertionError/.test(fail.evidence ?? ''), String(fail.evidence));

const sem = R.runCt({ id: 'CT-03' }, {}, { cwd: ws });
ok('sem comando → inconclusivo (nunca pass)', sem.status === 'inconclusivo', sem.status);
ok('sem comando nota o motivo', /sem teste automatizado/.test(sem.note ?? ''), String(sem.note));

const timeout = R.runCt(
  { id: 'CT-04' },
  { ctTests: { 'CT-04': 'sleep 2' } },
  { cwd: ws },
);
// tempo curto: usa timeoutMs no template
const t2 = R.runCt(
  { id: 'CT-05', module: 'r' },
  { testCommands: { r: { command: 'sleep 2', timeoutMs: 200 } } },
  { cwd: ws },
);
ok('timeout → bloqueado-por-dado', t2.status === 'bloqueado-por-dado', t2.status);

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-ct-runner: tudo ok');
  process.exit(0);
}
console.error('  FAIL ct-runner:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
