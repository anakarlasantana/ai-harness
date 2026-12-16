#!/usr/bin/env node
/**
 * check-orchestrator-fanout.mjs — a prosa do orquestrador cobra o paralelismo.
 *
 * Etapa 6 do plano multi-agente (L2/L5/L6). A camada de prosa (Tan) é a mais
 * fraca: por isso ela só conta aqui porque é COBRADA por este check.
 *
 * Alvo = workspace do usuário (`HARNESS_TARGET` ou `../IN`). Sem alvo, pula.
 *   - `harness-orchestrator.md`: tem a seção de paralelismo/fan-out
 *   - `auditoria-completa.md`: Fase 1 (BE) e Fase 2 (FE) podem rodar em paralelo
 *   - `auditoria-in.json`: fan-out das personas de julgamento
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const alvo = process.env.HARNESS_TARGET ?? path.resolve(RAIZ, '..', 'IN');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ler = (rel) => {
  const f = path.join(alvo, rel);
  return existsSync(f) ? readFileSync(f, 'utf8') : null;
};

const orq = ler('.kiro/agents/prompts/harness-orchestrator.md');
const aud = ler('.kiro/steering/auditoria-completa.md');
const audin = ler('.kiro/agents/auditoria-in.json');

if (!orq && !aud && !audin) {
  console.log(`  skip alvo ausente (${alvo}) — sem .kiro/ para conferir`);
  process.exit(0);
}

ok('orquestrador: cita paralelismo/fan-out', Boolean(orq) && /paralel|fan-out/i.test(orq), 'harness-orchestrator.md');
ok('orquestrador: exige o mesmo turno', Boolean(orq) && /mesmo turno/i.test(orq));
ok('orquestrador: merge fica com o orquestrador', Boolean(orq) && /\bmerge\b/i.test(orq));
ok('auditoria: Fase 1 e Fase 2 podem rodar em paralelo', Boolean(aud) && /Fase 1[^\n]*Fase 2[^\n]*paralelo/i.test(aud), 'auditoria-completa.md');
ok('auditoria-in: fan-out das personas', Boolean(audin) && /FAN-OUT/i.test(audin));

if (falhas.length > 0) {
  console.error(`\ncheck-orchestrator-fanout: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-orchestrator-fanout: tudo ok');
