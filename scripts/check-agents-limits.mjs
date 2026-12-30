#!/usr/bin/env node
/**
 * check-agents-limits.mjs — PHASE-04 (H7): `agents.limits` no contrato e os
 * defaults D8 (maxDepth 2, maxParallel 3, maxAgentsPerTrace 24, maxAttempts 2).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { limitsOf, budgetOf, DEFAULT_AGENTS_LIMITS } = await import(path.join(RAIZ, 'dist', 'agents', 'Limits.js'));

const c = checker('check-agents-limits');

c.ok('defaults D8: maxDepth 2', DEFAULT_AGENTS_LIMITS.maxDepth === 2);
c.ok('defaults D8: maxParallel 3', DEFAULT_AGENTS_LIMITS.maxParallel === 3);
c.ok('defaults D8: maxAgentsPerTrace 24', DEFAULT_AGENTS_LIMITS.maxAgentsPerTrace === 24);
c.ok('defaults D8: maxAttemptsPerTask 2', DEFAULT_AGENTS_LIMITS.maxAttemptsPerTask === 2);

c.ok('limitsOf({}) devolve os defaults', limitsOf({}).maxDepth === 2 && limitsOf({}).maxParallel === 3);
{
  const l = limitsOf({ agents: { limits: { maxDepth: 4, maxParallel: 8 } } });
  c.ok('limitsOf lê o contrato do alvo (maxDepth 4, maxParallel 8)', l.maxDepth === 4 && l.maxParallel === 8);
}
{
  const b = budgetOf({ ...DEFAULT_AGENTS_LIMITS, budget: { tokens: 5000 } });
  c.ok('budgetOf: maxAgents/maxParallel do contrato; tokens do budget', b.maxAgents === 24 && b.maxParallel === 3 && b.tokens === 5000);
}

c.end();
