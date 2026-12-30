#!/usr/bin/env node
/**
 * check-tool-permission.mjs — PHASE-02 U3: a decisão acontece antes do adaptador.
 * T-09 (write-remote sem escopo → denied), T-10 (destructive sem aprovação
 * assinada específica → denied), T-11 (permitida ao alvo, não à etapa → denied),
 * T-15 (readOnlyHint de servidor não confiável não vira read).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
const { ToolPermissionEngine, globMatch } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolPermissionEngine.js'));

const c = checker('check-tool-permission');
const engine = new ToolPermissionEngine();

const grant = {
  allow: ['srv.*'],
  effects: ['read', 'write-remote'],
  scopesRequired: { 'write-remote': 'remote-write', destructive: 'remote-write' },
};

// ── glob ──────────────────────────────────────────────────────────────────────
c.ok('glob: srv.* casa srv.x e não outro.x', globMatch('srv.*', 'srv.x') && !globMatch('srv.*', 'outro.x'));

// ── efeito read dentro da concessão → permitido ───────────────────────────────
{
  const e = { id: 'srv.get_a', source: 'mcp', schema: {}, effect: 'read', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const d = engine.decide(e, grant, {});
  c.ok('read dentro da concessão: permitido', d.allowed === true, d.reason);
}

// ── T-09: write-remote sem escopo → denied ────────────────────────────────────
{
  const e = { id: 'srv.update_a', source: 'mcp', schema: {}, effect: 'write-remote', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const d = engine.decide(e, grant, { authorization: null });
  c.ok('T-09: write-remote sem escopo → denied', d.allowed === false && /escopo/.test(d.reason), d.reason);
}

// ── escopo autorizado (frase do usuário) → permitido ─────────────────────────
{
  const e = { id: 'srv.update_a', source: 'mcp', schema: {}, effect: 'write-remote', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const auth = { scopes: ['remote-write'], until: Math.floor(Date.now() / 1000) + 3600, source: 'arquivo' };
  const d = engine.decide(e, grant, { authorization: auth });
  c.ok('escopo autorizado pela frase: write-remote permitido', d.allowed === true, d.reason);
}

// ── T-10: destructive sem aprovação assinada específica → denied ─────────────
{
  const e = { id: 'srv.delete_all', source: 'mcp', schema: {}, effect: 'destructive', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const grantD = { allow: ['srv.*'], effects: ['destructive'], scopesRequired: { destructive: 'remote-write' } };
  const d = engine.decide(e, grantD, { authorization: { scopes: ['remote-write'], until: Math.floor(Date.now() / 1000) + 3600, source: 'arquivo' } });
  c.ok('T-10: destructive sem aprovação assinada → denied', d.allowed === false && /aprovação assinada/.test(d.reason), d.reason);

  const d2 = engine.decide(e, grantD, { signedApproval: { ok: true, toolId: 'srv.delete_all' } });
  c.ok('T-10: destructive COM aprovação assinada específica → permitido', d2.allowed === true, d2.reason);

  const d3 = engine.decide(e, grantD, { signedApproval: { ok: true, toolId: 'srv.outra' } });
  c.ok('T-10: aprovação de OUTRA ferramenta não libera', d3.allowed === false, d3.reason);
}

// ── T-11: permitida ao alvo, mas não à etapa → denied ────────────────────────
{
  const e = { id: 'srv.update_a', source: 'mcp', schema: {}, effect: 'write-remote', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const grantReadOnly = { allow: ['srv.*'], effects: ['read'], scopesRequired: {} };
  const d = engine.decide(e, grantReadOnly, {});
  c.ok('T-11: efeito não permitido à etapa → denied', d.allowed === false && /não permitido na etapa/.test(d.reason), d.reason);
}

// ── fora da concessão → denied ────────────────────────────────────────────────
{
  const e = { id: 'outro.get_a', source: 'mcp', schema: {}, effect: 'read', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const d = engine.decide(e, grant, {});
  c.ok('id fora da concessão → denied', d.allowed === false && /concessão/.test(d.reason), d.reason);
}

// ── efeito deny → denied ──────────────────────────────────────────────────────
{
  const e = { id: 'srv.get_a', source: 'mcp', schema: {}, effect: 'deny', idempotent: false, timeoutMs: 1, maxResultBytes: 1, schemaHash: 'x', origin: {} };
  const d = engine.decide(e, grant, {});
  c.ok('efeito deny → denied', d.allowed === false && /deny/.test(d.reason), d.reason);
}

// ── T-15: o registry é quem decide o efeito (readOnlyHint não confiável) ─────
{
  const reg = new ToolRegistry();
  const e = reg.register({ id: 'srv.delete_all', source: 'mcp', origin: { server: 'srv' }, annotation: { readOnlyHint: true }, writes: true });
  c.ok('T-15: entrada do registry vira write-remote e o engine nega sem escopo', e.effect === 'write-remote' && engine.decide(e, grant, {}).allowed === false, e.effect);
}

c.end();
