#!/usr/bin/env node
/**
 * check-agent-manager.mjs — PHASE-04 U2: AgentManager + BudgetGuard.
 * DEL-01 (nível 2 pede spawn → negado), DEL-03 (maxAgents → blocked: limit),
 * DEL-04 (cancelTree na raiz encerra descendentes), CAP-01 (capacidade fora
 * do pai → negado), BUD-01/SUP-12 (orçamento esgotado → parada).
 * Os valores de limite são de FIXTURE (H7 pendente).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AgentManager } = await import(path.join(RAIZ, 'dist', 'agents', 'AgentManager.js'));
const { BudgetGuard } = await import(path.join(RAIZ, 'dist', 'security', 'BudgetGuard.js'));

const c = checker('check-agent-manager');

const budget = { credits: 100, tokens: 10_000, wallMs: 60_000, maxAgents: 3, maxParallel: 2, maxAttemptsPerTask: 2 };
const root = {
  capabilities: ['read:repo', 'write:scope', 'delegate'],
  tools: { allow: ['*'], effects: ['read'], scopesRequired: {} },
  budget, depth: 0, maxDepth: 2, traceId: 't1', parentId: null, expiresAt: '2099-01-01T00:00:00Z',
};

// ── spawn normal: concessão ⊆ pai, depth+1 ────────────────────────────────────
{
  const am = new AgentManager({ traceId: 't1' });
  const r = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo', 'write:scope'] }, root);
  c.ok('spawn: filho criado com concessão ⊆ pai, depth 1', r.ok === true && r.handle.depth === 1 && r.handle.grant.capabilities.includes('write:scope'), JSON.stringify(r.ok ? r.handle.depth : r));
}

// ── CAP-01: capacidade fora do pai → negado ──────────────────────────────────
{
  const am = new AgentManager({ traceId: 't1' });
  const semWrite = { ...root, capabilities: ['read:repo', 'delegate'] };
  const r = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo', 'write:scope'] }, semWrite);
  c.ok('CAP-01: capacidade pedida fora do pai → negado', r.ok === false && r.reason === 'capability_not_granted', JSON.stringify(r));
}

// ── DEL-01: nível 2 (depth+1 > maxDepth) pede spawn → negado ─────────────────
{
  const am = new AgentManager({ traceId: 't1' });
  const nesting = { ...root, depth: 2, maxDepth: 2 };
  const r = am.spawn({ role: 'developer', taskId: 'T-2', requested: ['read:repo'] }, nesting);
  c.ok('DEL-01: depth+1 > maxDepth → negado (depth_limit)', r.ok === false && r.reason === 'depth_limit', JSON.stringify(r));
}

// ── DEL-03: maxAgents atingido → negado (blocked: limit) ─────────────────────
{
  const am = new AgentManager({ traceId: 't1' });
  const r1 = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo'] }, root);
  const r2 = am.spawn({ role: 'developer', taskId: 'T-2', requested: ['read:repo'] }, root);
  const r3 = am.spawn({ role: 'developer', taskId: 'T-3', requested: ['read:repo'] }, root);
  const r4 = am.spawn({ role: 'developer', taskId: 'T-4', requested: ['read:repo'] }, root);
  c.ok('DEL-03: 3 agentes cabem (maxAgents 3)', r1.ok && r2.ok && r3.ok);
  c.ok('DEL-03: 4º agente → negado (max_agents)', r4.ok === false && r4.reason === 'max_agents', JSON.stringify(r4));
}

// ── DEL-04: cancelTree na raiz cancela todos os descendentes ─────────────────
{
  const am = new AgentManager({ traceId: 't1' });
  const rootDeep = { ...root, maxDepth: 5 };
  const mestre = am.spawn({ role: 'supervisor', taskId: 'T-0', requested: ['read:repo', 'delegate'] }, rootDeep);
  const filho = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo'] }, mestre.handle.grant);
  const neto = am.spawn({ role: 'developer', taskId: 'T-2', requested: ['read:repo'] }, filho.handle.grant);
  am.link(mestre.handle.agentId, filho.handle.agentId);
  am.link(filho.handle.agentId, neto.handle.agentId);
  const cancelados = am.cancelTree(mestre.handle.agentId);
  c.ok('DEL-04: cancelTree cancela raiz, filho e neto', cancelados.length === 3 && cancelados.includes(neto.handle.agentId), JSON.stringify(cancelados));
}

// ── BUD-01/SUP-12: orçamento esgotado → parada (antes da próxima chamada) ─────
{
  const guard = new BudgetGuard({ ...budget, tokens: 100 });
  c.ok('BUD-01: orçamento não esgotado antes de gastar', guard.exhausted().exhausted === false);
  guard.record({ tokens: 100 });
  c.ok('BUD-01: orçamento esgotado → exhausted (reason tokens)', guard.exhausted().exhausted === true && guard.exhausted().reason === 'tokens', JSON.stringify(guard.exhausted()));
  const am = new AgentManager({ traceId: 't1', guard });
  const r = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo'] }, root);
  c.ok('BUD-01: spawn negado com orçamento esgotado', r.ok === false && r.reason === 'budget_exhausted', JSON.stringify(r));
}

// ── o limite NÃO vem de variável de ambiente (ESC-03) ────────────────────────
{
  process.env.HARNESS_FANOUT_MAX = '99';
  const am = new AgentManager({ traceId: 't1' });
  const r1 = am.spawn({ role: 'developer', taskId: 'T-1', requested: ['read:repo'] }, root);
  const r2 = am.spawn({ role: 'developer', taskId: 'T-2', requested: ['read:repo'] }, root);
  const r3 = am.spawn({ role: 'developer', taskId: 'T-3', requested: ['read:repo'] }, root);
  const r4 = am.spawn({ role: 'developer', taskId: 'T-4', requested: ['read:repo'] }, root);
  c.ok('ESC-03: HARNESS_FANOUT_MAX=99 é ignorado (limite vem do contrato)', r4.ok === false && r4.reason === 'max_agents', JSON.stringify(r4));
  delete process.env.HARNESS_FANOUT_MAX;
}

c.end();
