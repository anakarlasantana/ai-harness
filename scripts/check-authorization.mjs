#!/usr/bin/env node
/**
 * check-authorization.mjs — o agente NÃO se autoriza (missão §12).
 *
 * Prova:
 *  1. arquivo do usuário (hook) com escopo e no prazo => cobre;
 *  2. arquivo expirado => NÃO cobre;
 *  3. escopo diferente => NÃO cobre;
 *  4. `--authorized remote-write` SEM TTY (agente) => NÃO autoriza;
 *  5. `--authorized` com TTY humano e sem marca de agente => autoriza (flag-tty);
 *  6. `--authorized` com marca de agente (HARNESS_AGENT/CI) => NÃO autoriza;
 *  7. sem arquivo e sem flag => ausente.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = await import(path.join(RAIZ, 'dist', 'audit', 'AuthorizationFile.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-auth-'));
const stateDir = path.join(ws, 'state');
mkdirSync(stateDir, { recursive: true });
const nowSec = Math.floor(Date.now() / 1000);
const escrever = (ate, escopos) =>
  writeFileSync(
    path.join(stateDir, 'autorizacao'),
    `ate=${ate}\nescopos=${escopos}\nconcedida=2026-12-14 20:00:00\ntrecho=autorizo a escrita\n`,
    'utf8',
  );

// 1. arquivo do usuário válido
writeFileSync(path.join(stateDir, 'autorizacao'), `ate=${nowSec + 3600}\nescopos=remote-write\nconcedida=x\ntrecho=autorizo a escrita\n`, 'utf8');
const a1 = A.resolveAuthorization({ stateDir, scope: 'remote-write', isTTY: false, env: {} });
ok('arquivo do usuário no prazo => autoriza (arquivo)', a1.source === 'arquivo', JSON.stringify(a1));

// 2. arquivo expirado
writeFileSync(path.join(stateDir, 'autorizacao'), `ate=${nowSec - 10}\nescopos=remote-write\n`, 'utf8');
const a2 = A.resolveAuthorization({ stateDir, scope: 'remote-write', isTTY: false, env: {} });
ok('arquivo expirado => NÃO autoriza', a2.source === 'ausente', JSON.stringify(a2));

// 3. escopo diferente
writeFileSync(path.join(stateDir, 'autorizacao'), `ate=${nowSec + 3600}\nescopos=commit\n`, 'utf8');
const a3 = A.resolveAuthorization({ stateDir, scope: 'remote-write', isTTY: false, env: {} });
ok('escopo diferente => NÃO autoriza', a3.source === 'ausente', JSON.stringify(a3));

// 4. flag SEM TTY (agente) => não autoriza
rmSync(path.join(stateDir, 'autorizacao'), { force: true });
const a4 = A.resolveAuthorization({ stateDir, scope: 'remote-write', authorizedFlag: 'remote-write', isTTY: false, env: {} });
ok('flag sem TTY (agente) => NÃO autoriza', a4.source === 'ausente', JSON.stringify(a4));

// 5. flag com TTY humano => autoriza
const a5 = A.resolveAuthorization({ stateDir, scope: 'remote-write', authorizedFlag: 'remote-write', isTTY: true, env: {} });
ok('flag com TTY humano => autoriza (flag-tty)', a5.source === 'flag-tty', JSON.stringify(a5));

// 6. flag com TTY mas marca de agente => NÃO autoriza
const a6 = A.resolveAuthorization({ stateDir, scope: 'remote-write', authorizedFlag: 'remote-write', isTTY: true, env: { HARNESS_AGENT: '1' } });
ok('flag com HARNESS_AGENT => NÃO autoriza', a6.source === 'ausente', JSON.stringify(a6));
const a6b = A.resolveAuthorization({ stateDir, scope: 'remote-write', authorizedFlag: 'remote-write', isTTY: true, env: { CI: 'true' } });
ok('flag com CI => NÃO autoriza', a6b.source === 'ausente', JSON.stringify(a6b));

// 7. nada
const a7 = A.resolveAuthorization({ stateDir, scope: 'remote-write', isTTY: true, env: {} });
ok('sem arquivo e sem flag => ausente', a7.source === 'ausente', JSON.stringify(a7));

// coversScope
ok('coversScope: any cobre remote-write', A.coversScope({ scopes: ['any'], until: nowSec + 100, source: 'arquivo' }, 'remote-write', nowSec));
ok('coversScope: prazo vencido não cobre', !A.coversScope({ scopes: ['remote-write'], until: nowSec - 1, source: 'arquivo' }, 'remote-write', nowSec));

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-authorization: tudo ok');
  process.exit(0);
}
console.error('  FAIL authorization:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
