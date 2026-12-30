#!/usr/bin/env node
/**
 * check-scope-overlap.mjs — PHASE-05 U2 (PAR-01): escopo sobreposto.
 * Tarefas com `scope` sobreposto não rodam na mesma onda: o grafo registra a
 * dependência implícita (ondas separadas).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph, scopeOverlap } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));

const c = checker('check-scope-overlap');

function node(id, scope, dependsOn = []) {
  return { id, goal: id, dependsOn, scope, boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 1, state: 'pending', attempts: 0, evidence: [], updatedAt: 'x' };
}

// ── scopeOverlap ──────────────────────────────────────────────────────────────
c.ok('scopeOverlap: src/** e src/a/** sobrepõem', scopeOverlap(['src/**'], ['src/a/**']));
c.ok('scopeOverlap: src/** e e2e/** não sobrepõem', !scopeOverlap(['src/**'], ['e2e/**']));
c.ok('scopeOverlap: src/a.ts e src/a.ts iguais', scopeOverlap(['src/a.ts'], ['src/a.ts']));

// ── PAR-01: duas tarefas com escopo sobreposto → dependência implícita ───────
{
  const g = new TaskGraph('t', [node('A', ['src/auth/**']), node('B', ['src/auth/login.ts'])]);
  const pares = g.overlapPairs();
  c.ok('PAR-01: detecta o par sobreposto', pares.length === 1 && pares[0].includes('A') && pares[0].includes('B'), JSON.stringify(pares));
  g.addImplicitDependency('B', 'A');
  c.ok('PAR-01: dependência implícita registrada (B depende de A)', g.get('B').dependsOn.includes('A'));
  c.ok('PAR-01: após a implícita, não há mais par em aberto', g.overlapPairs().length === 0);
}

// ── sem sobreposição → sem dependência implícita ─────────────────────────────
{
  const g = new TaskGraph('t', [node('A', ['src/a/**']), node('B', ['src/b/**'])]);
  c.ok('escopos disjuntos não criam dependência', g.overlapPairs().length === 0);
}

// ── a dependência implícita não cria ciclo ───────────────────────────────────
{
  const g = new TaskGraph('t', [node('A', ['src/x/**']), node('B', ['src/x/y.ts'], ['A'])]);
  c.ok('já existe dependência explícita → não conta como par', g.overlapPairs().length === 0);
}

c.end();
