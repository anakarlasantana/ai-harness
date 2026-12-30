#!/usr/bin/env node
/**
 * check-task-graph.mjs — PHASE-03 U1: TaskGraph e transições.
 * Positivo: todas as transições válidas do spec 3.4 passam; refreshReady.
 * Negativo: uma amostra das inválidas lança e não grava (RUN-03); ciclo de
 * dependência reprova na construção.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph, VALID_TRANSITIONS, InvalidTransitionError } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));

const c = checker('check-task-graph');

function node(id, dependsOn = [], state = 'pending') {
  return {
    id, goal: `fazer ${id}`, dependsOn, scope: ['src/**'], boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 2, state, attempts: 0,
    evidence: [], updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

// ── transições válidas: cada uma existe na tabela ────────────────────────────
{
  const esperadas = [
    ['pending', 'ready'], ['ready', 'running'], ['running', 'verifying'], ['running', 'awaiting_human'],
    ['running', 'cancelled'], ['awaiting_human', 'running'], ['verifying', 'done'], ['verifying', 'retry'],
    ['verifying', 'blocked'], ['retry', 'running'], ['blocked', 'pending'], ['done', 'integrated'],
    ['integrated', 'rolled_back'],
  ];
  const faltam = esperadas.filter(([f, t]) => !VALID_TRANSITIONS[f].includes(t));
  c.ok('todas as transições válidas do spec 3.4 existem', faltam.length === 0, JSON.stringify(faltam));
}

// ── RUN-03: transição inválida lança e não grava ─────────────────────────────
{
  const g = new TaskGraph('t1', [node('A', [], 'pending')]);
  let erro = null;
  try { g.transition('A', 'done'); } catch (e) { erro = e; }
  c.ok('RUN-03: transição inválida lança InvalidTransitionError', erro instanceof InvalidTransitionError, erro?.message);
  c.ok('RUN-03: transição inválida não grava (estado continua pending)', g.get('A').state === 'pending');
}

// ── amostra de inválidas ─────────────────────────────────────────────────────
{
  const invalidas = [['pending', 'done'], ['ready', 'done'], ['done', 'running'], ['cancelled', 'running'], ['blocked', 'done']];
  let todas = true;
  for (const [de, para] of invalidas) {
    const g = new TaskGraph('t', [{ ...node('A'), state: de }]);
    try { g.transition('A', para); todas = false; } catch { /* esperado */ }
  }
  c.ok('amostra de transições inválidas todas lançam', todas);
}

// ── refreshReady: dependência satisfeita libera ──────────────────────────────
{
  const g = new TaskGraph('t', [node('A', [], 'done'), node('B', ['A'], 'pending')]);
  const prontas = g.refreshReady();
  c.ok('refreshReady libera B quando A está done', prontas.includes('B') && g.get('B').state === 'ready');
}
{
  const g = new TaskGraph('t', [node('A', [], 'blocked'), node('B', ['A'], 'pending')]);
  const prontas = g.refreshReady();
  c.ok('B não fica ready enquanto A não está satisfeita (P-03)', !prontas.includes('B') && g.get('B').state === 'pending');
}

// ── ciclo de dependência reprova na construção ───────────────────────────────
{
  let erro = null;
  try { new TaskGraph('t', [node('A', ['B']), node('B', ['A'])]); } catch (e) { erro = e; }
  c.ok('ciclo de dependência reprova na construção', erro !== null && /ciclo/.test(erro.message), erro?.message);
}
{
  let erro = null;
  try { new TaskGraph('t', [node('A', ['B'])]); } catch (e) { erro = e; }
  c.ok('dependência de tarefa inexistente reprova', erro !== null && /não está no grafo/.test(erro.message), erro?.message);
}

c.end();
