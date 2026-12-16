#!/usr/bin/env node
/**
 * check-alloc-specialists.mjs — cada especialista tem modelo PRÓPRIO declarado.
 *
 * Etapa 3 do plano multi-agente (L9/L10). Antes o especialista herdava o modelo
 * do primário (`{...opts}`) → fan-out em `spec` = 3x claude-opus-5.5 (2.0x).
 *
 *   - `resolveSpecialists` devolve modelo do especialista quando declarado
 *   - sem `model` no especialista → herda o do primário (compatível)
 *   - etapa de julgamento: tier `fast` no especialista é recusado (trava)
 *   - sem `specialists` declarado → etapa serial (vazio)
 *   - mutação: remover `model` de um especialista “obrigatório” reprova
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AgentAllocator } = await import(path.join(RAIZ, 'dist', 'context', 'AgentAllocator.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const agents = {
  catalog: ['claude-opus-5.5', 'gpt-5.6-luna', 'glm-5', 'qwen3-coder-next'],
  byStage: {
    spec: {
      agent: 'project-manager',
      model: 'claude-opus-5.5',
      tier: 'strong',
      effort: 'high',
      specialists: [
        { agent: 'risk-analyst', model: 'glm-5', tier: 'strong', effort: 'medium' },
        { agent: 'test-engineer', model: 'gpt-5.6-luna', tier: 'strong', effort: 'low' },
      ],
    },
    review: {
      agent: 'code-reviewer', model: 'gpt-5.6-luna', tier: 'strong', effort: 'high',
      specialists: [
        { agent: 'security-auditor', tier: 'fast', effort: 'low' },
        { agent: 'architecture-reviewer' },
      ],
    },
    code: { agent: 'developer', model: 'qwen3-coder-next', tier: 'fast', effort: 'low' },
  },
};

const alloc = new AgentAllocator(agents, {}, undefined);

// ── 1. resolveSpecialists com modelo próprio ────────────────────────────────
const specEsp = alloc.resolveSpecialists('spec', undefined, 'claude-opus-5.5');
ok('spec: 2 especialistas', specEsp.length === 2, String(specEsp.length));
ok('spec: risk-analyst usa glm-5 (não o primário)', specEsp[0]?.model === 'glm-5', specEsp[0]?.model);
ok('spec: test-engineer usa gpt-5.6-luna', specEsp[1]?.model === 'gpt-5.6-luna', specEsp[1]?.model);
ok('spec: source = specialist', specEsp.every((e) => e.source === 'specialist'));

// ── 2. sem model no especialista → herda o do primário ──────────────────────
const revEsp = alloc.resolveSpecialists('review', undefined, 'gpt-5.6-luna');
ok('review: esp sem model herda o do primário', revEsp[1]?.model === 'gpt-5.6-luna', revEsp[1]?.model);

// ── 3. trava de qualidade: julgamento recusa tier fast ─────────────────────
ok('review: esp com tier fast é recusado (vira balanced)', revEsp[0]?.tier !== 'fast', revEsp[0]?.tier);
ok('review: a trava explica o ajuste', /fast/.test(revEsp[0]?.adjusted ?? ''), revEsp[0]?.adjusted);

// ── 4. etapa sem specialists → serial ───────────────────────────────────────
ok('code: sem specialists → vazio', alloc.resolveSpecialists('code', undefined, 'qwen3-coder-next').length === 0);

// ── 5. enableTools declarado é preservado ───────────────────────────────────
const agents2 = { ...agents, byStage: { ...agents.byStage, spec: { ...agents.byStage.spec, specialists: [{ agent: 'context-gatherer', model: 'glm-5', enableTools: true }] } } };
const alloc2 = new AgentAllocator(agents2, {}, undefined);
ok('spec: enableTools=true é preservado', alloc2.resolveSpecialists('spec', undefined, 'claude-opus-5.5')[0]?.enableTools === true);

// ── 6. mutação: especialista declarado sem model e sem primário reprova ─────
const semModelo = alloc.resolveSpecialists('review', undefined, undefined);
ok('mutação: sem model e sem primário → model undefined (a guarda exige declarar)', semModelo[0]?.model === undefined, String(semModelo[0]?.model));

if (falhas.length > 0) {
  console.error(`\ncheck-alloc-specialists: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-alloc-specialists: tudo ok');
