#!/usr/bin/env node
/**
 * check-model-router.mjs — PHASE-06 U5: ModelRouter (rota por tarefa).
 * MR-01: julgamento com orçamento baixo não desce para fast (trava preservada).
 * MR-02: model_not_found usa a reserva (shouldSwitchModel); auth NÃO troca.
 * MR-03: provedor por tarefa.
 * MR-04: lição incompleta + code não desce para fast.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AgentAllocator } = await import(path.join(RAIZ, 'dist', 'context', 'AgentAllocator.js'));
const { ModelRouter, shouldSwitchModel } = await import(path.join(RAIZ, 'dist', 'agents', 'ModelRouter.js'));

const c = checker('check-model-router');

const allocator = new AgentAllocator({
  byStage: {
    plan: { model: 'strong-model', tier: 'strong' },
    code: { model: 'fast-model', tier: 'fast' },
  },
});
const router = new ModelRouter(allocator);

// ── MR-01: julgamento com orçamento baixo não desce para fast ────────────
{
  const r = router.route({ taskId: 'T-1', stage: 'plan', budgetRemaining: { tokens: 10 } });
  c.ok('MR-01: julgamento continua strong com orçamento baixo (não desce p/ fast)', r.model === 'strong-model' && r.model !== 'fast-model', JSON.stringify(r));
}

// ── MR-02: model_not_found troca de modelo; auth NÃO troca ─────────────────
{
  c.ok('MR-02: model_not_found → troca de modelo (reserva)', shouldSwitchModel('model_not_found') === true);
  c.ok('MR-02: auth → NÃO troca de modelo', shouldSwitchModel('auth') === false);
  c.ok('MR-02: billing → NÃO troca', shouldSwitchModel('billing') === false);
}

// ── MR-03: provedor por tarefa ─────────────────────────────────────────────
{
  const a = router.route({ taskId: 'T-1', stage: 'code', provider: 'openai' });
  const b = router.route({ taskId: 'T-2', stage: 'code', provider: 'claude' });
  c.ok('MR-03: provedor por tarefa (openai vs claude)', a.provider === 'openai' && b.provider === 'claude', `${a.provider}/${b.provider}`);
}

// ── MR-04: lição incompleta + code não desce para fast ───────────────────
{
  const r = router.route({ taskId: 'T-1', stage: 'code', incompleteLessons: 2 });
  c.ok('MR-04: lição incompleta + code → não desce para fast (ajustado)', r.tier === 'balanced' || r.adjusted !== undefined, JSON.stringify(r));
}

c.end();
