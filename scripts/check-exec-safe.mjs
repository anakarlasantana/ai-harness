#!/usr/bin/env node
/**
 * check-exec-safe.mjs — PHASE-01A U5 (H11, AUD-009): o execSafe só roda comandos
 * da whitelist REDUZIDA (sem node/python/docker genéricos) ou comandos DECLARADOS
 * no contrato (`declared`). Negativos: node -e, docker, python3 lançam.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { execSafe } = await import(path.join(RAIZ, 'dist', 'engine', 'CommandRunner.js'));
const c = checker('check-exec-safe');
const NODE = process.execPath;

// ── positivos ─────────────────────────────────────────────────────────────
{
  const r = await execSafe('git --version', process.cwd());
  c.ok('comando da whitelist roda (git)', r.ok === true && /git version/i.test(r.stdout), `ok=${r.ok}`);
}
{
  // declared: argv fixo (via legítima fora dos genéricos)
  const r = await execSafe('', process.cwd(), { declared: { argv: [NODE, '-e', "console.log('oi')"] } });
  c.ok('comando declarado roda', r.ok === true && r.stdout.includes('oi'), `ok=${r.ok}`);
}
{
  const t0 = Date.now();
  const r = await execSafe('', process.cwd(), { timeoutMs: 300, declared: { argv: [NODE, '-e', 'setTimeout(()=>{}, 3000)'] } });
  c.ok('timeoutMs mata (SIGKILL)', r.timedOut === true && Date.now() - t0 < 2500, `timedOut=${r.timedOut}`);
}
{
  const r = await execSafe('', process.cwd(), { declared: { argv: [NODE, '-e', "for(let i=0;i<200;i++) console.log('L'+i)"] } });
  c.ok('clipped corta saída longa (200>150)', r.clipped.includes('lines omitted') && r.clipped.split('\n').length < 200);
}

// ── negativos: genéricos REMOVIDOS lançam ────────────────────────────────
for (const cmd of ['node -e 1', 'docker ps', 'python3 -c 1']) {
  let lancou = false;
  try { await execSafe(cmd, process.cwd()); } catch { lancou = true; }
  c.ok(`recusa genérico removido: "${cmd}"`, lancou);
}
{
  let lancou = false;
  try { await execSafe('curl http://exemplo', process.cwd()); } catch { lancou = true; }
  c.ok('raiz fora da whitelist lança', lancou);
}
{
  let lancou = false;
  try { await execSafe('git; rm -rf /tmp/x', process.cwd()); } catch { lancou = true; }
  c.ok('`;` não encadeia (root com `;` não casa whitelist)', lancou);
}

// ── @legacy: ambiente completo herdado (U4 CredentialBroker ainda não integrado)
{
  const r = await execSafe('', process.cwd(), { env: { FAKE_SECRET: 'sk-fake-vazou' }, declared: { argv: [NODE, '-e', "console.log(process.env.FAKE_SECRET ?? 'ausente')"] } });
  c.legacy('AUD-019', 'execSafe: ambiente completo herdado (FAKE_SECRET aparece no filho)', r.stdout.includes('sk-fake-vazou'));
}

c.end();
