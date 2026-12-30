#!/usr/bin/env node
/**
 * check-plan-to-graph.mjs — PHASE-03 U3: plano aprovado → grafo.
 * Fixture `tarefas.md` (gramática de uma linha) e `tasks.md` (checklist do Kiro,
 * sem `wave`) geram o grafo esperado (RUN-04: só a gramática, plano anonimizado).
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseTaskPlan } = await import(path.join(RAIZ, 'dist', 'spec', 'TaskPlan.js'));
const { planToGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'PlanToGraph.js'));

const c = checker('check-plan-to-graph');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-plan-'));

// ── tarefas.md (gramática de uma linha) ───────────────────────────────────────
{
  writeFileSync(path.join(dir, 'tarefas.md'), [
    '- **T-1** · escopo: `backend/x/**` · fronteira: produto · cobre: CA-1, CA-2 · wave: 1',
    '- **T-2** · escopo: `e2e/**` · fronteira: teste · cobre: CA-2 · wave: 2 (depende T-1)',
  ].join('\n'));
  const plano = parseTaskPlan(dir);
  const g = planToGraph(plano, 'trace-x');
  const t1 = g.get('T-1');
  const t2 = g.get('T-2');
  c.ok('tarefas.md: 2 tarefas no grafo', g.all().length === 2, String(g.all().length));
  c.ok('tarefas.md: T-1 escopo/fronteira/cobre/state', t1 && t1.scope.includes('backend/x/**') && t1.boundary === 'produto' && t1.covers.includes('CA-1') && t1.state === 'pending', JSON.stringify(t1?.scope));
  c.ok('tarefas.md: T-2 depende de T-1', t2 && t2.dependsOn.includes('T-1') && t2.boundary === 'teste');
  c.ok('tarefas.md: repos derivados do escopo', t1.repos.includes('backend') && t2.repos.includes('e2e'), `${t1.repos}/${t2.repos}`);
}

// ── tasks.md (checklist do Kiro, sem wave) ────────────────────────────────────
{
  const d2 = mkdtempSync(path.join(tmpdir(), 'harness-plan-kiro-'));
  writeFileSync(path.join(d2, 'tasks.md'), [
    '- [ ] **T-1 — criar endpoint.** Mexe em `src/api/**` e cobre CA-1.',
    '- [ ] **T-2 — teste do endpoint.** Mexe em `e2e/**` e cobre CA-1.',
  ].join('\n'));
  const plano = parseTaskPlan(d2);
  const g = planToGraph(plano, 'trace-k');
  c.ok('tasks.md: checklist vira grafo com 2 tarefas', g.all().length === 2, String(g.all().length));
  c.ok('tasks.md: escopo/cobre inferidos', g.get('T-1')?.scope.includes('src/api/**') && g.get('T-1')?.covers.includes('CA-1'));
  c.ok('tasks.md: frontier teste no T-2', g.get('T-2')?.boundary === 'teste');
  rmSync(d2, { recursive: true, force: true });
}

rmSync(dir, { recursive: true, force: true });
// ── declaredRepos: tasks.md do IN (escopo relativo) → repos do contrato ─────
{
  const d3 = mkdtempSync(path.join(tmpdir(), 'harness-plan-in-'));
  writeFileSync(path.join(d3, 'tasks.md'), '- [ ] **T-1 — x.** mexe em `src/views/a.vue` e cobre CA-1.');
  const plano = parseTaskPlan(d3);
  const g = planToGraph(plano, 'trace-in', { declaredRepos: ['sin.frontend'] });
  c.ok('declaredRepos: escopo relativo → repos do contrato (sin.frontend)', JSON.stringify(g.get('T-1')?.repos) === JSON.stringify(['sin.frontend']), JSON.stringify(g.get('T-1')?.repos));
  rmSync(d3, { recursive: true, force: true });
}

c.end();
