#!/usr/bin/env node
/**
 * check-approval-service.mjs — PHASE-01B U5: ApprovalService (Ed25519 via ssh-keygen -Y).
 * APV-01 valido -> ok; APV-02 sem registro -> recusa; APV-04 sha diferente -> recusa;
 * APV-05 expirado -> recusa; APV-07 revogado -> recusa; APV-09 sandbox recusa assinar.
 */
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AS = await import(path.join(RAIZ, 'dist', 'security', 'ApprovalService.js'));

const c = checker('check-approval-service');
const home = mkdtempSync(path.join(tmpdir(), 'harness-apv-home-'));
const cwd = mkdtempSync(path.join(tmpdir(), 'harness-apv-cwd-'));
process.env.HARNESS_HOME = home;

const init = AS.initKeys('teste');
c.ok('initKeys gera chave + allowed_signers', init.ok === true, init.reason);
const target = AS.targetHash(cwd);
const SHA = 'a'.repeat(64);

// monta e assina um payload valido
const p1 = AS.buildPayload({ target, kind: 'spec', id: 'S1', criteriaSha: SHA, planSha: null, scopes: [], by: 'teste', oneShot: false });
const s1 = AS.sign(p1);
c.ok('APV-01: assinatura gravada', s1.ok === true, s1.reason);
c.ok('APV-01: verify valido libera', AS.verify(cwd, 'spec', 'S1', SHA).ok === true, JSON.stringify(AS.verify(cwd, 'spec', 'S1', SHA)));

// APV-02: sem registro -> recusa (frontmatter forjado nao conta)
c.ok('APV-02: spec sem registro assinado e recusada', AS.verify(cwd, 'spec', 'OUTRA', SHA).ok === false);

// APV-04: criteriaSha diferente -> recusa
c.ok('APV-04: criteriaSha diferente e recusado', AS.verify(cwd, 'spec', 'S1', 'b'.repeat(64)).ok === false);

// APV-05: expirado -> recusa
{
  const exp = AS.buildPayload({ target, kind: 'spec', id: 'EXP', criteriaSha: SHA, planSha: null, scopes: [], by: 'teste', oneShot: false, ttlMs: -1000 });
  AS.sign(exp);
  c.ok('APV-05: assinatura expirada e recusada', AS.verify(cwd, 'spec', 'EXP', SHA).ok === false);
}

// APV-07: revogado -> recusa
{
  const rv = AS.buildPayload({ target, kind: 'spec', id: 'REV', criteriaSha: SHA, planSha: null, scopes: [], by: 'teste', oneShot: false });
  AS.sign(rv);
  c.ok('APV-07a: antes de revogar, verify libera', AS.verify(cwd, 'spec', 'REV', SHA).ok === true);
  AS.revoke(cwd, rv.nonce);
  c.ok('APV-07b: depois de revogar, verify recusa', AS.verify(cwd, 'spec', 'REV', SHA).ok === false);
}

// APV-09: dentro do sandbox, sign recusa
{
  const antes = process.env.HARNESS_SANDBOX;
  process.env.HARNESS_SANDBOX = '1';
  const sb = AS.sign(AS.buildPayload({ target, kind: 'spec', id: 'SBX', criteriaSha: SHA, planSha: null, scopes: [], by: 'teste', oneShot: false }));
  c.ok('APV-09: sign recusa dentro do sandbox (HARNESS_SANDBOX=1)', sb.ok === false, sb.reason);
  if (antes === undefined) delete process.env.HARNESS_SANDBOX; else process.env.HARNESS_SANDBOX = antes;
}

rmSync(home, { recursive: true, force: true });
rmSync(cwd, { recursive: true, force: true });
c.end();
