#!/usr/bin/env node
/**
 * simulate-fluxo.mjs — o FLUXO COMPLETO de uma feature no palco (MON-004), 0 crédito.
 *
 * Emite, para UM único `traceId`, a mesma sequência que o harness real emite
 * quando uma feature passa por todas as etapas:
 *
 *   spec → (aprovada pelo humano 👤) → plan → code → qa → review → debug → ship
 *        → validada (ai verify ready)
 *
 * Cada troca de etapa emite um evento `stage {from, to, state:'start'}` (o
 * avatar viajante sai de uma sala e vai para a outra) e `done` (selo ✓).
 * A aprovação e a validação levam `actor: 'human'` / `'harness'`.
 *
 * Uso:
 *   node scripts/simulate-fluxo.mjs             # com o dashboard aberto (SSE ao vivo)
 *   node scripts/simulate-fluxo.mjs --once      # sem sleep
 *   node scripts/simulate-fluxo.mjs --id FEAT-1 # outro traceId
 *
 * Grava em `.harness/logs/events.jsonl` (o mesmo canal do monitor).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MON-007: tudo que a simulação emite é `simulated` (o monitor esconde por padrão).
process.env.HARNESS_EVENT_SOURCE ??= 'simulated';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { EventBus, agentIdOf, defaultEventLogPath, stageTransitionEvent } = await import(
  path.join(RAIZ, 'dist', 'core', 'AgentEvent.js')
);

const args = process.argv.slice(2);
const ONCE = args.includes('--once');
const idIdx = args.indexOf('--id');
const TRACE = idIdx >= 0 ? args[idIdx + 1] : 'FEAT-FLUXO';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pausa = ONCE ? 0 : 500;
const modelo = 'demo-model';

// MON-006: CENTRALIZADO (monitor do harness, qualquer projeto) + espelho no repo.
const bus = new EventBus(defaultEventLogPath(RAIZ), { centralCwd: RAIZ });
const emit = (e) => bus.emitAgent({ v: 1, at: new Date().toISOString(), traceId: TRACE, ...e });

/** Evento de transição de etapa (o mesmo helper que o `runStage` usa). */
const stageEvent = (from, to, state, actor = 'agent') =>
  emit(stageTransitionEvent({ traceId: TRACE, from, to, state, actor, model: modelo }));

/** Fan-out de um stage: primário delega, especialistas em paralelo, fecha. */
async function rodarStage(stage, primario, especialistas) {
  const idPrim = agentIdOf(primario, TRACE, stage);
  emit({ agentId: idPrim, parentId: null, squad: stage, persona: primario, phase: 'thinking',
         model: modelo, location: { room: stage, desk: primario } });
  await sleep(pausa);
  emit({ agentId: idPrim, parentId: null, squad: stage, persona: primario, phase: 'waiting',
         model: modelo, location: { room: stage, desk: primario } });
  await sleep(pausa);
  for (const esp of especialistas) {
    const idEsp = agentIdOf(esp.persona, TRACE, stage);
    emit({ agentId: idEsp, parentId: idPrim, squad: stage, persona: esp.persona, phase: esp.phase,
           model: esp.modelo, location: { room: stage, desk: esp.persona },
           handoff: { from: idPrim, to: idEsp, reason: 'fan-out' } });
    await sleep(pausa);
    emit({ agentId: idEsp, parentId: idPrim, squad: stage, persona: esp.persona,
           phase: esp.ok ? 'done' : 'error', model: esp.modelo, ok: esp.ok,
           ...(esp.ok ? {} : { error: esp.erro }), durationMs: 1200 });
    await sleep(pausa);
  }
  emit({ agentId: idPrim, parentId: null, squad: stage, persona: primario, phase: 'done',
         model: modelo, ok: true, durationMs: 3200,
         metrics: { credits: 0, tokensIn: 300, tokensOut: 200, requests: 1 } });
  await sleep(pausa);
}

console.log(`simulate-fluxo: traceId=${TRACE} · log=${path.relative(RAIZ, defaultEventLogPath(RAIZ))}`);

// 1) SPEC — levantamento (e o gate humano aprova: "autenticado")
stageEvent('spec', 'spec', 'start');
await rodarStage('spec', 'project-manager', [
  { persona: 'estimation-analyst', phase: 'thinking', modelo, ok: true },
]);
stageEvent('spec', 'spec', 'done');
stageEvent('spec', 'spec', 'approved', 'human'); // gate G1 (ai spec approve)
await sleep(pausa);

// 2) PLAN — spec -> plan (avatar viaja de spec para plan)
stageEvent('spec', 'plan', 'start');
await rodarStage('plan', 'project-manager', [
  { persona: 'estimation-analyst', phase: 'thinking', modelo, ok: true },
]);
stageEvent('spec', 'plan', 'done');
await sleep(pausa);

// 3) CODE — plan -> code (developer delega; test-engineer e code-reviewer)
stageEvent('plan', 'code', 'start');
await rodarStage('code', 'developer', [
  { persona: 'test-engineer', phase: 'testing', modelo, ok: true },
  { persona: 'code-reviewer', phase: 'reviewing', modelo, ok: true },
]);
stageEvent('plan', 'code', 'done');
await sleep(pausa);

// 4) QA — code -> qa
stageEvent('code', 'qa', 'start');
await rodarStage('qa', 'test-engineer', [
  { persona: 'code-reviewer', phase: 'reviewing', modelo, ok: true },
  { persona: 'security-auditor', phase: 'reviewing', modelo, ok: true },
  { persona: 'architecture-reviewer', phase: 'reviewing', modelo, ok: true },
]);
stageEvent('code', 'qa', 'done');
await sleep(pausa);

// 5) REVIEW — qa -> review
stageEvent('qa', 'review', 'start');
await rodarStage('review', 'code-reviewer', [
  { persona: 'security-auditor', phase: 'reviewing', modelo, ok: true },
  { persona: 'architecture-reviewer', phase: 'reviewing', modelo, ok: true },
]);
stageEvent('qa', 'review', 'done');
await sleep(pausa);

// 6) DEBUG — review -> debug (cenário de BUG: um especialista falha)
stageEvent('review', 'debug', 'start');
await rodarStage('debug', 'developer', [
  { persona: 'context-gatherer', phase: 'reading', modelo, ok: true },
  { persona: 'techlead', phase: 'thinking', modelo, ok: false, erro: 'buraco de teste (demo)' },
]);
stageEvent('review', 'debug', 'done');
await sleep(pausa);

// 7) SHIP — debug -> ship
stageEvent('debug', 'ship', 'start');
await rodarStage('ship', 'developer', [
  { persona: 'code-reviewer', phase: 'reviewing', modelo, ok: true },
  { persona: 'security-auditor', phase: 'reviewing', modelo, ok: true },
  { persona: 'web-performance-auditor', phase: 'reviewing', modelo, ok: true },
]);
stageEvent('debug', 'ship', 'done');
await sleep(pausa);

// 8) VALIDAÇÃO — ai verify ready verde (harness) -> feature validada
stageEvent('ship', 'validated', 'validated', 'harness');
await sleep(pausa);

console.log('simulate-fluxo: fluxo completo emitido (spec→plan→code→qa→review→debug→ship→validated)');
console.log('abra o escritorio:  ai ops dashboard  ->  http://127.0.0.1:4317/#/office (ou http://127.0.0.1:3000/ redireciona)');
console.log('commit: manual (você commita no terminal — o harness não faz git)');
