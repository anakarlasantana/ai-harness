#!/usr/bin/env node
/**
 * check-task-runner-parallel.mjs — PHASE-05 U1 (Parte 5): escalonador paralelo.
 * P-01: 3 tarefas independentes com latência fixa → tempo < soma.
 * P-02: maxParallel=2 → nunca 3 em running (teto observado).
 * P-04: 1 de 3 falha → 2 integradas; o relatório mostra a falha.
 * P-05: um agente trava (timeout) → cancelled; os outros seguem.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
const { TaskRunner } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskRunner.js'));

const c = checker('check-task-runner-parallel');

function node(id, dependsOn = []) {
  return {
    id, goal: id, dependsOn, scope: ['src/**'], boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: false }, maxAttempts: 1, state: 'pending', attempts: 0,
    evidence: [], updatedAt: '2026-12-30T00:00:00.000Z',
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── P-01: 3 tarefas independentes em paralelo → tempo < soma ──────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B'), node('C')]);
  const LAT = 120;
  const t0 = Date.now();
  const runner = new TaskRunner({
    graph: g, maxParallel: 3,
    runAgent: async () => { await sleep(LAT); return { status: 'completed', summary: 'ok', claims: [], questions: [] }; },
  });
  const sum = await runner.run();
  const dt = Date.now() - t0;
  c.ok('P-01: 3 tarefas independentes em paralelo (tempo < soma)', dt < LAT * 3 * 0.75 && sum.done.length === 3, `dt=${dt}ms soma=${LAT * 3}ms done=${sum.done}`);
  c.ok('P-01: concorrência observada = 3', runner.observedMaxParallel === 3, String(runner.observedMaxParallel));
}

// ── P-02: maxParallel=2 → nunca 3 em running ─────────────────────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B'), node('C'), node('D')]);
  const runner = new TaskRunner({
    graph: g, maxParallel: 2,
    runAgent: async () => { await sleep(40); return { status: 'completed', summary: 'ok', claims: [], questions: [] }; },
  });
  await runner.run();
  c.ok('P-02: maxParallel=2 → concorrência observada ≤ 2', runner.observedMaxParallel <= 2, String(runner.observedMaxParallel));
}

// ── P-04: 1 de 3 falha → 2 done; a falha aparece ─────────────────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B'), node('C')]);
  const runner = new TaskRunner({
    graph: g, maxParallel: 3,
    runAgent: async (task) => {
      await sleep(20);
      if (task.id === 'B') return { status: 'failed', summary: 'falhou', claims: [], questions: [] };
      return { status: 'completed', summary: 'ok', claims: [], questions: [] };
    },
  });
  const sum = await runner.run();
  c.ok('P-04: 1 falha isolada → 2 done, 1 blocked', sum.done.length === 2 && sum.blocked.includes('B'), JSON.stringify(sum));
}

// ── P-05: um agente trava → cancelled; os outros seguem ─────────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B'), node('C')]);
  const runner = new TaskRunner({
    graph: g, maxParallel: 3,
    runAgent: async (task) => {
      if (task.id === 'B') {
        await sleep(50);
        throw Object.assign(new Error('timeout'), { name: 'AbortError' });
      }
      await sleep(20);
      return { status: 'completed', summary: 'ok', claims: [], questions: [] };
    },
  });
  const sum = await runner.run();
  c.ok('P-05: agente que falha por timeout não derruba os outros', sum.done.includes('A') && sum.done.includes('C'), JSON.stringify(sum));
}

c.end();
