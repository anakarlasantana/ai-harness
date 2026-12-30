#!/usr/bin/env node
/**
 * check-budget-pool.mjs — PHASE-06 U6: BudgetGuard aplicado em paralelo (BUD-02).
 * Vários agentes em paralelo compartilham o orçamento do trace: a SOMA não
 * ultrapassa o orçamento (o excesso é recusado).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { SharedBudgetPool, PooledBudgetGuard } = await import(path.join(RAIZ, 'dist', 'security', 'BudgetGuard.js'));

const c = checker('check-budget-pool');

const budget = { credits: 100, tokens: 1000, wallMs: 60_000, maxAgents: 10, maxParallel: 4, maxAttemptsPerTask: 2 };
const pool = new SharedBudgetPool(budget);
const g1 = new PooledBudgetGuard(pool);
const g2 = new PooledBudgetGuard(pool);

// 3 agentes em paralelo gastam 40 tokens cada = 120 de 1000 → ok
c.ok('agente 1: 40 tokens reservados', g1.tryRecord({ tokens: 40 }).ok === true);
c.ok('agente 2: 40 tokens reservados', g2.tryRecord({ tokens: 40 }).ok === true);
c.ok('agente 3: 40 tokens reservados', g1.tryRecord({ tokens: 40 }).ok === true);
c.ok('soma (120) abaixo do orçamento (1000)', pool.usage.tokens === 120, String(pool.usage.tokens));

// estoura: tentar reservar 900 → recusa (soma passaria do orçamento)
const r = g2.tryRecord({ tokens: 900 });
c.ok('BUD-02: reserva que ultrapassa o orçamento é recusada', r.ok === false && r.reason === 'tokens', JSON.stringify(r));
c.ok('BUD-02: a soma NÃO ultrapassou o orçamento', pool.usage.tokens === 120, String(pool.usage.tokens));

// créditos idem
const pool2 = new SharedBudgetPool(budget);
const a = new PooledBudgetGuard(pool2);
const b = new PooledBudgetGuard(pool2);
c.ok('créditos: 60 + 40 = 100 ok', a.tryRecord({ credits: 60 }).ok && b.tryRecord({ credits: 40 }).ok);
c.ok('BUD-02: créditos esgotados → exhausted(credits)', pool2.exhausted().exhausted === true && pool2.exhausted().reason === 'credits');
c.ok('BUD-02: nova reserva com créditos esgotados é recusada', a.tryRecord({ credits: 1 }).ok === false);

c.end();
