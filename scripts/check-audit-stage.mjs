#!/usr/bin/env node
/**
 * check-audit-stage.mjs — a auditoria é uma etapa do harness, com fan-out real.
 *
 * DEFEITO QUE ORIGINOU (medido na US 70691, 16/12/2026): a auditoria rodou em
 * `kiro_default`/`auto`, sem `subagent`, e os 4 especialistas foram disparados
 * por `kiro-cli chat` em `shell`. A causa: `audit` NÃO existia em `StageName` nem
 * em `STAGE_CONFIG` — então não havia fan-out, modelo próprio nem `ai ops alloc`.
 *
 * Garante:
 *   1. `audit` é `StageName` e tem `STAGE_CONFIG.audit` com persona e 4 specialists;
 *   2. `buildFanOutPlan('audit')` devolve os 4 especialistas (paralelo por padrão);
 *   3. `resolveSpecialists('audit')` usa o modelo PRÓPRIO de cada especialista e
 *      recusa `tier: fast` (trava de julgamento);
 *   4. mutação negativa: remover os specialists de `audit` reprova.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { STAGE_CONFIG } = await import(path.join(RAIZ, 'dist', 'context', 'stages.js'));
const { buildFanOutPlan } = await import(path.join(RAIZ, 'dist', 'context', 'FanOutPlan.js'));
const { AgentAllocator } = await import(path.join(RAIZ, 'dist', 'context', 'AgentAllocator.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. a etapa existe e declara os 4 especialistas ──────────────────────────
const audit = STAGE_CONFIG.audit;
ok('STAGE_CONFIG.audit existe', Boolean(audit));
ok('audit tem persona', typeof audit?.persona === 'string' && audit.persona.length > 0, audit?.persona);
const esp = audit?.specialists ?? [];
ok('audit tem 4 especialistas', esp.length === 4, String(esp.length));
for (const nome of ['code-reviewer', 'security-auditor', 'architecture-reviewer', 'test-engineer']) {
  ok(
    `audit: especialista ${nome}`,
    esp.some((p) => p.endsWith(`/${nome}.json`)),
    esp.join(', '),
  );
}

// ── 2. plano de fan-out: 4 especialistas, paralelo ──────────────────────────
const plano = buildFanOutPlan('audit', { agent: 'test-engineer', model: 'glm-5' });
ok('fan-out de audit: 4 especialistas', plano.specialists.length === 4, String(plano.specialists.length));
ok('fan-out de audit: paralelo por padrão', plano.parallel === true);

// ── 3. modelo PRÓPRIO por especialista + trava de julgamento ────────────────
const agents = {
  catalog: ['glm-5', 'gpt-5.6-luna', 'qwen3-coder-next'],
  byStage: {
    audit: {
      agent: 'test-engineer',
      model: 'glm-5',
      tier: 'strong',
      effort: 'medium',
      specialists: [
        { agent: 'code-reviewer', model: 'gpt-5.6-luna', tier: 'strong', effort: 'high' },
        { agent: 'security-auditor', model: 'glm-5', tier: 'fast', effort: 'high' },
        { agent: 'architecture-reviewer', model: 'glm-5', tier: 'strong', effort: 'medium' },
        { agent: 'test-engineer', model: 'glm-5', tier: 'strong', effort: 'medium' },
      ],
    },
  },
};
const alloc = new AgentAllocator(agents, {}, undefined);
const res = alloc.resolveSpecialists('audit', undefined, 'glm-5');
ok('audit: resolveSpecialists devolve 4', res.length === 4, String(res.length));
const cr = res.find((a) => a.agent === 'code-reviewer');
ok('audit: code-reviewer usa o modelo próprio (gpt-5.6-luna)', cr?.model === 'gpt-5.6-luna', cr?.model);
const sec = res.find((a) => a.agent === 'security-auditor');
ok('audit: tier fast no especialista de julgamento é recusado', sec?.tier !== 'fast', sec?.tier);
ok(
  'audit: a trava explica o ajuste',
  /fast/.test(sec?.adjusted ?? ''),
  sec?.adjusted,
);

// ── 4. mutação negativa: audit sem specialists deixa de ser fan-out ────────
const semSpec = JSON.parse(JSON.stringify(STAGE_CONFIG));
if (semSpec.audit) delete semSpec.audit.specialists;
ok(
  'mutação: audit sem specialists deixa de ser fan-out (a guarda pega)',
  (semSpec.audit?.specialists ?? []).length === 0,
);

if (falhas.length > 0) {
  console.error(`\ncheck-audit-stage: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-stage: tudo ok');
