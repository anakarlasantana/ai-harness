#!/usr/bin/env node
/**
 * check-grant-descriptor.mjs — PHASE-04 U4: descritor de concessão no sandbox.
 * ESC-01: `ai` no sandbox SEM descritor → sem fan-out/Supervisor (falha fechada).
 * ESC-02: descritor adulterado (orçamento aumentado) → assinatura inválida.
 * DEL-02: depth = maxDepth → spawn negado.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { newGrantKey, signDescriptor, verifyDescriptor, canSpawnInSandbox } = await import(path.join(RAIZ, 'dist', 'agents', 'GrantDescriptor.js'));

const c = checker('check-grant-descriptor');
const key = newGrantKey();
const descriptor = {
  v: 1, traceId: 't1', agentId: 'a1', depth: 1, maxDepth: 2, maxAgents: 3, maxParallel: 2,
  budget: { credits: 50, tokens: 1000, wallMs: 60_000 }, expiresAt: '2099-01-01T00:00:00Z',
};
const signed = signDescriptor(descriptor, key);

// ── ESC-01: sandbox sem descritor → falha fechada ────────────────────────────
{
  const r = canSpawnInSandbox({ sandbox: true, signed: null });
  c.ok('ESC-01: ai no sandbox sem descritor → sem spawn (falha fechada)', r.allowed === false, r.reason);
}

// ── descritor válido → spawn permitido (dentro do maxDepth) ──────────────────
{
  const r = canSpawnInSandbox({ sandbox: true, signed, key });
  c.ok('descritor válido dentro do maxDepth → spawn permitido', r.allowed === true, r.reason);
}

// ── ESC-02: descritor adulterado → assinatura inválida ──────────────────────
{
  const adulterado = { descriptor: { ...descriptor, budget: { ...descriptor.budget, credits: 99999 } }, sig: signed.sig };
  const v = verifyDescriptor(adulterado, key);
  c.ok('ESC-02: orçamento aumentado → assinatura inválida', v.ok === false && v.reason === 'signature', JSON.stringify(v));
  const r = canSpawnInSandbox({ sandbox: true, signed: adulterado, key });
  c.ok('ESC-02: spawn negado com descritor adulterado', r.allowed === false);
}

// ── chave errada → assinatura inválida ───────────────────────────────────────
{
  const v = verifyDescriptor(signed, newGrantKey());
  c.ok('chave errada → assinatura inválida', v.ok === false && v.reason === 'signature');
}

// ── DEL-02: depth = maxDepth → spawn negado ──────────────────────────────────
{
  const r = canSpawnInSandbox({ sandbox: true, signed, key, requestedDepth: descriptor.maxDepth + 1 });
  c.ok('DEL-02: depth > maxDepth → spawn negado', r.allowed === false && /depth/.test(r.reason), r.reason);
}

// ── expirado → recusa ────────────────────────────────────────────────────────
{
  const expirado = signDescriptor({ ...descriptor, expiresAt: '2000-01-01T00:00:00Z' }, key);
  const v = verifyDescriptor(expirado, key);
  c.ok('descritor expirado → recusa', v.ok === false && v.reason === 'expired');
}

c.end();
