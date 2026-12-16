#!/usr/bin/env node
/**
 * check-agent-router.mjs — a persona mais capacitada para a área do diff (AUD-010).
 *
 * DEFEITO QUE ORIGINOU: a alocação escolhia o agente só por etapa (`byStage`) e
 * tipo de demanda (`byDemand`); a área do diff não pesava.
 *
 * Prova:
 *   1. `routePersona` casa regex sobre o caminho do diff e devolve agent/model;
 *   2. sem regra que case → `{}` (cai na persona da etapa);
 *   3. regra com `stage` diferente não é aplicada;
 *   4. regex inválida não quebra (segue para a próxima);
 *   5. mutação: sem regra, o modelo da etapa continua valendo.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { routePersona, renderRouting } = await import(path.join(RAIZ, 'dist', 'context', 'AgentRouter.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const rules = [
  { match: 'src/auth/|\\.guard\\.ts', stage: 'code', agent: 'security-auditor', model: 'glm-5', why: 'área de auth' },
  { match: 'migrations/|schema\\.prisma', stage: 'code', agent: 'techlead', model: 'gpt-5.6-terra' },
];

// ── 1. casa a área do diff ──────────────────────────────────────────────────
const r1 = routePersona('code', ['src/auth/token.service.ts'], rules);
ok('diff em auth → security-auditor + glm-5', r1.agent === 'security-auditor' && r1.model === 'glm-5', JSON.stringify(r1));
ok('matched traz a regra', r1.matched === rules[0].match, String(r1.matched));

const r2 = routePersona('code', 'prisma/schema.prisma', rules);
ok('diff em schema → techlead', r2.agent === 'techlead', JSON.stringify(r2));

// ── 2. sem regra que case → persona da etapa ───────────────────────────────
const r3 = routePersona('code', ['src/views/Home.vue'], rules);
ok('sem regra → {} (cai na persona da etapa)', !r3.matched && !r3.agent, JSON.stringify(r3));
ok('render sem regra diz "sem regra"', /sem regra/.test(renderRouting(r3)), renderRouting(r3));

// ── 3. stage diferente não aplica ───────────────────────────────────────────
const r4 = routePersona('plan', ['src/auth/token.service.ts'], rules);
ok('regra de code não vale em plan', !r4.matched, JSON.stringify(r4));

// ── 4. regex inválida não quebra ─────────────────────────────────────────────
const r5 = routePersona('code', ['src/auth/token.service.ts'], [{ match: '([', stage: 'code', agent: 'x' }, ...rules]);
ok('regex inválida é ignorada (segue para a próxima)', r5.agent === 'security-auditor', JSON.stringify(r5));

// ── 5. mutação: sem regra, ninguém é escolhido ──────────────────────────────
const r6 = routePersona('code', ['src/auth/token.service.ts'], []);
ok('mutação: sem rules → persona da etapa', !r6.matched, JSON.stringify(r6));

if (falhas.length > 0) {
  console.error(`\ncheck-agent-router: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-agent-router: tudo ok');
