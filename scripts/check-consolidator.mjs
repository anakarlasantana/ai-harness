#!/usr/bin/env node
/**
 * check-consolidator.mjs — PHASE-04 U7: consolidação estruturada (SUP-10).
 * Relatório por tarefa (critério → evidência → arquivos → agente → modelo);
 * o texto livre fica como anexo DENTRO do envelope DADO; conclusão só com todas
 * as tarefas finais em done/integrated (SUP-11).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { consolidate } = await import(path.join(RAIZ, 'dist', 'agents', 'Consolidator.js'));
const { isWrapped } = await import(path.join(RAIZ, 'dist', 'security', 'ContentTrust.js'));

const c = checker('check-consolidator');

function task(id, state, claims = [], summary = '') {
  return {
    id, goal: id, dependsOn: [], scope: ['src/**'], boundary: 'produto', covers: ['CA-1'], repos: ['src'],
    verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 1, state, attempts: 1,
    agent: { persona: 'developer', model: 'm1' },
    result: { status: 'completed', summary, claims, questions: [] },
    evidence: [{ kind: 'command', ref: 'npm test', ok: true, at: '2026-12-30T00:00:00.000Z' }],
    updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

// ── SUP-10: relatório estruturado por tarefa ──────────────────────────────────
{
  const tasks = [task('T-1', 'done', [{ criterion: 'CA-1', evidenceRef: 'ev.txt' }], 'feito'), task('T-2', 'done')];
  const r = consolidate('t1', tasks, { filesChangedByTask: { 'T-1': ['src/a.ts'] } });
  c.ok('SUP-10: relatório tem 2 tarefas', r.tasks.length === 2);
  c.ok('SUP-10: por tarefa: critério, evidência, arquivos, agente, modelo', r.tasks[0].criteria.includes('CA-1') && r.tasks[0].evidence.length === 1 && r.tasks[0].filesChanged.includes('src/a.ts') && r.tasks[0].agent === 'developer' && r.tasks[0].model === 'm1', JSON.stringify(r.tasks[0]));
  c.ok('SUP-10: não é concatenação (texto livre vai em anexo)', r.annexes.length === 1 && !r.tasks[0].summary);
}

// ── o anexo fica DENTRO do envelope DADO ─────────────────────────────────────
{
  const r = consolidate('t1', [task('T-1', 'done', [{ criterion: 'CA-1', evidenceRef: 'e' }], 'texto livre do especialista')]);
  c.ok('anexo do especialista está dentro do envelope DADO', r.annexes.length === 1 && isWrapped(r.annexes[0]), r.annexes[0]?.slice(0, 60));
}

// ── SUP-11: conclusão exige todas as tarefas finais ──────────────────────────
{
  const done = consolidate('t1', [task('T-1', 'done'), task('T-2', 'done')]);
  c.ok('SUP-11: todas done → allFinal true', done.allFinal === true);
  const parcial = consolidate('t1', [task('T-1', 'done'), task('T-2', 'blocked')]);
  c.ok('SUP-11: uma blocked → allFinal false', parcial.allFinal === false);
  const vazio = consolidate('t1', []);
  c.ok('SUP-11: sem tarefas → allFinal false', vazio.allFinal === false);
}

c.end();
