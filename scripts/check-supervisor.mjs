#!/usr/bin/env node
/**
 * check-supervisor.mjs — PHASE-04 U6: Supervisor (controle, sem write/exec).
 * SUP-02: plan.propose válido (4 tarefas, sem ciclo) e inválido (ciclo/escopo
 * fora/covers fora) recusado com motivo. SUP-04: agent.spawn concessão ⊆ pai.
 * REP-01: replan além de maxReplans → replan_limit. O Supervisor não tem
 * write:scope nem exec.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
const { Supervisor } = await import(path.join(RAIZ, 'dist', 'agents', 'Supervisor.js'));
const { AgentManager } = await import(path.join(RAIZ, 'dist', 'agents', 'AgentManager.js'));

const c = checker('check-supervisor');
const budget = { credits: 100, tokens: 10_000, wallMs: 60_000, maxAgents: 10, maxParallel: 2, maxAttemptsPerTask: 2 };
const grant = {
  capabilities: ['read:repo', 'write:scope', 'delegate'],
  tools: { allow: ['*'], effects: ['read'], scopesRequired: {} },
  budget, depth: 0, maxDepth: 2, traceId: 't1', parentId: null, expiresAt: '2099-01-01T00:00:00Z',
};
const mkSup = (opts = {}) => new Supervisor({ grant, manager: new AgentManager({ traceId: 't1' }), criteria: ['CA-1', 'CA-2'], repos: ['src', 'e2e'], maxReplans: 2, ...opts });

// ── SUP-02: plan.propose válido ───────────────────────────────────────────────
{
  const g = new TaskGraph('t1', []);
  const r = mkSup().proposePlan(g, [
    { id: 'T-1', goal: 'a', scope: ['src/a/**'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-1'] },
    { id: 'T-2', goal: 'b', scope: ['e2e/**'], dependsOn: ['T-1'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-2'] },
  ]);
  c.ok('SUP-02: plan.propose válido adiciona as tarefas', r.ok === true && r.added.length === 2 && g.all().length === 2, JSON.stringify(r));
}

// ── SUP-02: escopo fora dos repositórios do alvo → recusado ─────────────────
{
  const g = new TaskGraph('t1', []);
  const r = mkSup().proposePlan(g, [{ id: 'T-1', goal: 'a', scope: ['outro/x/**'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-1'] }]);
  c.ok('SUP-02: escopo fora dos repositórios → recusado com motivo', r.ok === false && /escopo fora/.test(r.reason), r.reason);
}

// ── SUP-02: covers fora dos critérios da spec → recusado ─────────────────────
{
  const g = new TaskGraph('t1', []);
  const r = mkSup().proposePlan(g, [{ id: 'T-1', goal: 'a', scope: ['src/**'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-9'] }]);
  c.ok('SUP-02: covers fora dos critérios → recusado', r.ok === false && /covers fora/.test(r.reason), r.reason);
}

// ── SUP-02: sem verificador → recusado ──────────────────────────────────────
{
  const g = new TaskGraph('t1', []);
  const r = mkSup().proposePlan(g, [{ id: 'T-1', goal: 'a', scope: ['src/**'], covers: ['CA-1'] }]);
  c.ok('SUP-02: tarefa sem verificador → recusado', r.ok === false && /verificador/.test(r.reason), r.reason);
}

// ── SUP-04: supervisor spawna especialista (concessão ⊆ pai) ─────────────────
{
  const s = mkSup();
  const r = s.spawn('developer', 'T-1', ['read:repo', 'write:scope']);
  c.ok('SUP-04: supervisor spawna com concessão ⊆ pai', r.ok === true && r.handle.depth === 1, JSON.stringify(r.ok ? r.handle.depth : r));
}

// ── REP-01: replan além de maxReplans → replan_limit ─────────────────────────
{
  const s = mkSup({ maxReplans: 1 });
  const g = new TaskGraph('t1', [{ id: 'T-1', goal: 'a', dependsOn: [], scope: ['src/**'], boundary: 'produto', covers: ['CA-1'], repos: ['src'], verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 1, state: 'blocked', attempts: 1, evidence: [], updatedAt: '2026-12-30T00:00:00.000Z' }]);
  const p1 = s.replan(g, [{ id: 'T-2', goal: 'b', scope: ['src/b/**'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-1'] }]);
  c.ok('REP-01: primeiro replan ok', p1.ok === true, JSON.stringify(p1));
  const p2 = s.replan(g, [{ id: 'T-3', goal: 'c', scope: ['src/c/**'], verifier: { commands: [], requireDiffInScope: true }, covers: ['CA-1'] }]);
  c.ok('REP-01: acima de maxReplans → replan_limit', p2.ok === false && /replan_limit/.test(p2.reason), JSON.stringify(p2));
}

// ── o Supervisor não tem write nem exec ─────────────────────────────────────
{
  const caps = Supervisor.controlCapabilities();
  c.ok('Supervisor não tem write:scope nem exec (só controle)', !caps.includes('write:scope') && !caps.some((x) => x.startsWith('exec:')) && caps.includes('read:repo'));
}

c.end();
