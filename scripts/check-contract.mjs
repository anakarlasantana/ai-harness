#!/usr/bin/env node
/**
 * check-contract.mjs — o contrato de auditoria do alvo não pode ser decorativo.
 *
 * Prova três garantias que sustentam todo o resto:
 *   1. contrato válido passa e recebe os defaults (o alvo declara pouco);
 *   2. campo DESCONHECIDO dentro de `audit` falha citando o nome dele
 *      (antes o loader ignorava em silêncio e o gate declarado nunca rodava);
 *   3. valor inválido falha com o caminho do campo (`audit.visual.themes.0`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { validateAuditContract, resolveAuditContract } = await import(
  path.join(RAIZ, 'dist', 'audit', 'AuditContract.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// 1. vazio é válido e aplica defaults
const vazio = validateAuditContract({});
ok('audit vazio é válido', vazio.ok, JSON.stringify(vazio.errors));

const minimo = validateAuditContract({
  baseBranches: ['develop'],
  budget: {},
  visual: {},
});
ok('declaração mínima passa', minimo.ok, JSON.stringify(minimo.errors));

// Defaults vêm do resolvedor (o alvo que não declarou `decide` continua
// precisando saber que P0/P1 bloqueiam).
const r = resolveAuditContract({ baseBranches: ['develop'], budget: {}, visual: {} });
ok('budget.runsPerRound default 3', r.budget.runsPerRound === 3, String(r.budget.runsPerRound));
ok('budget.isolation default per-ct', r.budget.isolation === 'per-ct');
ok(
  'visual.themes default claro+escuro',
  JSON.stringify(r.visual.themes) === JSON.stringify(['claro', 'escuro']),
  JSON.stringify(r.visual.themes),
);
ok('visual.inspection.minChars default 40', r.visual.inspection.minChars === 40);
ok('impact.symbolCallers default call-site', r.impact.symbolCallers.mode === 'call-site');
ok('impact.routes default decorators', r.impact.routes === 'decorators');
ok('decide bloqueia P0 e P1', JSON.stringify(r.decide.blockedPriorities) === '["P0","P1"]');
ok('decide: nao_verificado impede approved', r.decide.unverifiedBlocksApproval === true);
ok('state.dir default .harness/state', r.state.dir === '.harness/state');
ok('sprint.whenBehind default stop', r.sprint.whenBehind === 'stop');
ok('laudo sem seções declaradas = lista vazia', Array.isArray(r.laudo.sections) || r.laudo.sections === undefined);
ok(
  'contrato resolvido mantém o que o alvo declarou',
  JSON.stringify(r.baseBranches) === '["develop"]',
  JSON.stringify(r.baseBranches),
);

// 2. campo desconhecido é ERRO e cita o nome (a correção do silêncio)
const extra = validateAuditContract({ baseBranches: ['develop'], gatilho: true, matrix: {} });
ok('campo desconhecido reprova', extra.ok === false, JSON.stringify(extra.errors));
ok(
  'erro cita o campo desconhecido',
  extra.errors.some((e) => e.includes('gatilho') && e.includes('matrix')),
  JSON.stringify(extra.errors),
);
ok(
  'erro diz que o harness não interpreta',
  extra.errors.some((e) => e.includes('não interpreta')),
  JSON.stringify(extra.errors),
);

// 3. valor inválido aponta o caminho
const invalido = validateAuditContract({ visual: { themes: ['sepia'] } });
ok('tema inválido reprova', invalido.ok === false, JSON.stringify(invalido.errors));
ok(
  'erro aponta o caminho do campo',
  invalido.errors.some((e) => e.includes('visual.themes')),
  JSON.stringify(invalido.errors),
);

// 4. o contrato REAL do /IN continua válido (não quebrar quem já usa)
const contratoIn = {
  baseBranches: ['develop', 'feature/sprint-*'],
  evidenceCriteria: { 'CA-5.1': ['lint nas linhas alteradas'] },
  repos: { 'sin.frontend': { test: 'npx vitest run', typecheck: 'npm run typecheck' } },
  probes: [{ id: 'p1', demand: '61317', repo: 'sin.frontend', command: 'node ../scripts/audit/probe.mjs' }],
};
const real = validateAuditContract(contratoIn);
ok('contrato atual do alvo continua válido', real.ok, JSON.stringify(real.errors));

if (falhas.length > 0) {
  console.error(`\ncheck-contract: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-contract: tudo ok');
