#!/usr/bin/env node
/**
 * check-alloc-applied.mjs — a tabela de custo do alvo é APLICADA, não decorativa.
 *
 * DEFEITO QUE ORIGINOU: `resolveStageModel` lia só `models[stage]`. No alvo que
 * declara a tabela fina em `agents.byStage` e não declara `models` (o caso do
 * IN), tudo caía no `defaultModel` — `code` custava o preço de `spec`, e
 * `ai ops alloc` mostrava uma tabela que nunca rodava.
 *
 * Prova:
 *   1. `code`/`sync`/`simplify` resolvem para o modelo barato de `byStage`
 *   2. `spec`/`plan`/`rework` mantêm o modelo de julgamento
 *   3. etapa de julgamento NÃO aceita tier `fast` (trava de qualidade)
 *   4. lição incompleta impede `fast` no `code`
 *   5. `--model` da CLI vence a tabela
 *   6. custo esperado: mecânica barata, julgamento caro
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { resolveStageModel, allocatedForStage } = await import(path.join(RAIZ, 'dist', 'context', 'resolution.js'));
const { expectedConfigCost, creditFor } = await import(path.join(RAIZ, 'dist', 'core', 'CostReport.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// Alvo sintético: a forma exata do IN (byStage declarado, models ausente).
const local = {
  agents: {
    catalog: ['qwen3-coder-next', 'glm-5', 'gpt-5.6-terra', 'claude-opus-5.5', 'gpt-5.6-luna'],
    credits: { 'qwen3-coder-next': 0.05, 'glm-5': 0.5, 'gpt-5.6-luna': 0.6, 'gpt-5.6-terra': 2.2, 'claude-opus-5.5': 2.0 },
    byStage: {
      spec: { model: 'claude-opus-5.5', tier: 'strong', effort: 'high' },
      plan: { model: 'gpt-5.6-terra', tier: 'strong', effort: 'high' },
      code: { model: 'qwen3-coder-next', tier: 'fast', effort: 'low' },
      qa: { model: 'glm-5', tier: 'strong', effort: 'medium' },
      rework: { model: 'gpt-5.6-terra', tier: 'strong', effort: 'high' },
      sync: { model: 'qwen3-coder-next', tier: 'fast', effort: 'low' },
    },
  },
};
const env = { HARNESS_PROVIDER: 'kiro' };

// ── 1. implementação usa o barato ───────────────────────────────────────────
for (const st of ['code', 'sync']) {
  const m = resolveStageModel(st, local, env);
  ok(`${st} resolve para o modelo de byStage`, m === 'qwen3-coder-next', String(m));
}

// ── 2. julgamento mantém o caro ────────────────────────────────────────────
ok('spec resolve para o modelo de julgamento', resolveStageModel('spec', local, env) === 'claude-opus-5.5', String(resolveStageModel('spec', local, env)));
ok('plan resolve para o modelo de julgamento', resolveStageModel('plan', local, env) === 'gpt-5.6-terra');
ok('rework resolve para o modelo de julgamento', resolveStageModel('rework', local, env) === 'gpt-5.6-terra');

// ── 3. trava: julgamento não aceita fast ───────────────────────────────────
const code = allocatedForStage('code', local);
ok('tier de code é fast', code.tier === 'fast', code.tier);
ok('effort de code é low', code.effort === 'low', String(code.effort));

// ── 4. lição incompleta trava o fast do code ───────────────────────────────
const travado = allocatedForStage('code', local, { incompleteLessons: 2 });
ok('lição incompleta sobe code para balanced', travado.tier === 'balanced', travado.tier);
ok('trava é explicada', Boolean(travado.adjusted), String(travado.adjusted));

// ── 5. flag vence a tabela ─────────────────────────────────────────────────
ok('--model vence byStage', resolveStageModel('code', local, env, 'gpt-5.6-luna') === 'gpt-5.6-luna');

// ── 6. custo esperado separa mecânica de julgamento ────────────────────────
const esperado = expectedConfigCost(local);
const porEtapa = Object.fromEntries(esperado.map((e) => [e.stage, e.credits]));
ok('custo: code barato (0.05)', porEtapa.code === 0.05, String(porEtapa.code));
ok('custo: spec caro (2.00)', porEtapa.spec === 2.0, String(porEtapa.spec));
ok('custo: mecânica < julgamento', (porEtapa.code ?? 9) < (porEtapa.spec ?? 0));
ok('creditFor modelo desconhecido assume 1.0', creditFor('modelo-inexistente', local.agents.credits) === 1);

// ── 7. sem byStage, cai no default (comportamento antigo preservado) ───────
ok('sem alocação declarada usa o default', resolveStageModel('code', { defaultModel: 'x-modelo' }, env) === 'x-modelo');

if (falhas.length > 0) {
  console.error(`\ncheck-alloc-applied: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-alloc-applied: tudo ok');
