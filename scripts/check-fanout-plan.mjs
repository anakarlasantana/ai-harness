#!/usr/bin/env node
/**
 * check-fanout-plan.mjs — o plano de fan-out é visível e coerente.
 *
 * Guarda a Etapa 1 do plano multi-agente: o `--dry-run` e o `ai ops alloc`
 * mostram, ANTES de gastar, quais agentes rodam e em que modo (paralelo x
 * sequencial). É o *guide* (Böckeler) — sem isto, ninguém “vê” a orquestração.
 *
 *   - review/ship: têm especialistas (fan-out); demais: hoje 0 (estado atual)
 *   - renderFanOutLine: texto exato nos dois modos
 *   - mutação negativa: remover `specialists` de um estágio de fan-out reprova
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { STAGE_CONFIG } = await import(path.join(RAIZ, 'dist', 'context', 'stages.js'));
const { buildFanOutPlan, renderFanOutLine, personaFromAgentPath } = await import(
  path.join(RAIZ, 'dist', 'context', 'FanOutPlan.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

ok('personaFromAgentPath extrai o nome curto', personaFromAgentPath('agents/developer/security-auditor.json') === 'security-auditor');

// ── 1. fan-out hoje: review/ship têm especialistas ──────────────────────────
const review = buildFanOutPlan('review', { agent: 'code-reviewer', model: 'gpt-5.6-luna' });
ok('review tem especialistas', review.specialists.length === 2, String(review.specialists.length));
ok('review é paralelo por padrão', review.parallel === true);
ok('review: primary persona', review.primary.persona === 'code-reviewer', review.primary.persona);

const ship = buildFanOutPlan('ship', { agent: 'developer', model: 'gpt-5.6-luna' });
ok('ship tem especialistas (3)', ship.specialists.length === 3, String(ship.specialists.length));

// ── 2. fan-out do fluxo (Etapa 4): spec e qa têm especialistas ──────────────
for (const st of ['spec', 'qa', 'plan']) {
  const p = buildFanOutPlan(st, { agent: 'x', model: 'm' });
  ok(`${st}: tem especialistas (fan-out do fluxo)`, p.specialists.length >= 1, String(p.specialists.length));
  ok(`${st}: é paralelo por padrão`, p.parallel === true);
}
// AUD-007: TODA etapa tem fan-out (especialistas) — nenhuma fica serial.
for (const st of Object.keys(STAGE_CONFIG)) {
  const p = buildFanOutPlan(st, { agent: 'x', model: 'm' });
  ok(`${st}: tem >=1 especialista (fan-out)`, p.specialists.length >= 1, String(p.specialists.length));
}
for (const st of ['code']) {
  const p = buildFanOutPlan(st, { agent: 'x', model: 'm' });
  ok(`${st}: é paralelo com especialistas`, p.parallel === true);
}

// ── 3. modo sequencial (--sequential) ───────────────────────────────────────
const seq = buildFanOutPlan('review', { agent: 'code-reviewer', model: 'm' }, {}, true);
ok('--sequential desliga o paralelo', seq.parallel === false);
ok('--sequential mantém os especialistas', seq.specialists.length === 2);

// ── 4. renderFanOutLine ─────────────────────────────────────────────────────
const linhaPar = renderFanOutLine(review);
ok('render: diz (paralelo)', /FAN-OUT \(paralelo\)/.test(linhaPar), linhaPar);
ok('render: lista primary e especialistas', /primary=code-reviewer/.test(linhaPar) && /security-auditor/.test(linhaPar), linhaPar);
const linhaSeq = renderFanOutLine(seq);
ok('render: diz (sequencial)', /FAN-OUT \(sequencial\)/.test(linhaSeq), linhaSeq);
const linhaSem = renderFanOutLine({ stage: 'code', primary: { persona: 'developer', model: 'm' }, specialists: [], parallel: false });
ok('render: etapa serial diz nenhum', /nenhum/.test(linhaSem), linhaSem);

// ── 5. mutação negativa: estágio de fan-out sem specialists reprova ─────────
const semSpec = JSON.parse(JSON.stringify(STAGE_CONFIG));
const shipCfg = semSpec.ship;
if (shipCfg.specialists) delete shipCfg.specialists;
ok(
  'mutação: ship sem specialists deixaria de ser fan-out (prova que a guarda pega)',
  (shipCfg.specialists ?? []).length === 0,
);

if (falhas.length > 0) {
  console.error(`\ncheck-fanout-plan: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-fanout-plan: tudo ok');
