#!/usr/bin/env node
/**
 * simulate-campus.mjs — popula o campus (MON-001) SEM crédito de modelo.
 *
 * O palco de `/` é alimentado por `AgentEvent` (SSE `/events` + replay
 * `/api/events`), que o `Orchestrator` emite quando uma etapa roda. Este script
 * emite a MESMA sequência com um provider fake/zero: um primário + N
 * especialistas em fan-out, com handoff, fases e um erro demonstrativo.
 *
 * Uso:
 *   node scripts/simulate-campus.mjs            # com o `ai ops dashboard` aberto
 *   node scripts/simulate-campus.mjs --once     # emite a árvore inteira sem sleep
 *   node scripts/simulate-campus.mjs --id 99999 # outro traceId
 *
 * Grava em `.harness/logs/events.jsonl` (o mesmo caminho do harness) e, se o
 * dashboard estiver aberto, o SSE entrega ao vivo. Custo: zero crédito.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MON-007: tudo que a simulação emite é `simulated` (o monitor esconde por padrão).
process.env.HARNESS_EVENT_SOURCE ??= 'simulated';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { EventBus, agentIdOf, defaultEventLogPath } = await import(path.join(RAIZ, 'dist', 'core', 'AgentEvent.js'));

const args = process.argv.slice(2);
const ONCE = args.includes('--once');
const idIdx = args.indexOf('--id');
const TRACE = idIdx >= 0 ? args[idIdx + 1] : 'HU-TESTE-001';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pausa = ONCE ? 0 : 600;

// MON-006: CENTRALIZADO (monitor do harness, qualquer projeto) + espelho no repo.
const bus = new EventBus(defaultEventLogPath(RAIZ), { centralCwd: RAIZ });
let seq = 0;
const emit = (e) => {
  bus.emitAgent({ v: 1, at: new Date().toISOString(), traceId: TRACE, ...e });
};

const SQUAD = 'audit';
const PRIMARIO = 'developer';
const idPrimario = agentIdOf(PRIMARIO, TRACE, SQUAD);
const modelo = 'demo-model';

console.log(`simulate-campus: traceId=${TRACE} · log=${path.relative(RAIZ, defaultEventLogPath(RAIZ))}`);

// 1) primário: waiting (delegou) -> thinking -> done
emit({ agentId: idPrimario, parentId: null, squad: SQUAD, persona: PRIMARIO, phase: 'waiting', model: modelo,
       location: { room: SQUAD, desk: PRIMARIO } });
await sleep(pausa);
emit({ agentId: idPrimario, parentId: null, squad: SQUAD, persona: PRIMARIO, phase: 'thinking', model: modelo,
       location: { room: SQUAD, desk: PRIMARIO } });
await sleep(pausa);

const especiais = [
  { persona: 'code-reviewer', phase: 'reading', modelo: 'demo-model-a', ok: true },
  { persona: 'security-auditor', phase: 'reviewing', modelo: 'demo-model-b', ok: true },
  { persona: 'architecture-reviewer', phase: 'writing', modelo: 'demo-model-c', ok: true },
  { persona: 'test-engineer', phase: 'testing', modelo: 'demo-model-d', ok: false }, // erro demonstrativo
];

// 2) fan-out: cada especialista vira nó filho do primário (handoff)
for (const esp of especiais) {
  const agentId = agentIdOf(esp.persona, TRACE, SQUAD);
  emit({
    agentId,
    parentId: idPrimario,
    squad: SQUAD,
    persona: esp.persona,
    phase: esp.phase,
    model: esp.modelo,
    location: { room: SQUAD, desk: esp.persona },
    handoff: { from: idPrimario, to: agentId, reason: 'fan-out da auditoria' },
    metrics: { credits: 0, tokensIn: 120, tokensOut: 80, requests: 1 },
  });
  await sleep(pausa);

  emit({
    agentId,
    parentId: idPrimario,
    squad: SQUAD,
    persona: esp.persona,
    phase: esp.ok ? 'done' : 'error',
    model: esp.modelo,
    ok: esp.ok,
    ...(esp.ok ? {} : { error: 'falha simulada do especialista (demo)' }),
    durationMs: 1234,
  });
  await sleep(pausa);
}

// 3) primário fecha
emit({
  agentId: idPrimario,
  parentId: null,
  squad: SQUAD,
  persona: PRIMARIO,
  phase: 'done',
  model: modelo,
  ok: true,
  durationMs: 4321,
  metrics: { credits: 0, tokensIn: 300, tokensOut: 200, requests: 1 },
});

seq++;
console.log(`simulate-campus: ${seq} árvore(s) emitida(s) · ${especiais.length + 1} agente(s) (1 primário + ${especiais.length} especialistas)`);
console.log('abra o escritorio:  ai ops dashboard  →  http://127.0.0.1:4317/#/office (ou http://127.0.0.1:3000/ redireciona)');
