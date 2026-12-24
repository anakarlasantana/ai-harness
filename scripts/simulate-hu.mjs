#!/usr/bin/env node
/**
 * simulate-hu.mjs — simula UMA HU passando pelo fluxo completo do harness, 0 crédito.
 *
 * Diferente do `simulate-fluxo.mjs` (que só emite eventos sintéticos), este script
 * dirige os COMANDOS REAIS do harness num workspace temporário:
 *
 *   ai spec new → spec review → spec approve (humano 👤) → plan create/verify
 *   → [etapas de LLM com provider FAKE] → ai verify ready <HU> (validada)
 *
 * As etapas que chamam o modelo (spec draft, plan draft, code, qa, review, ship)
 * usam um provider FAKE (texto "ok") via `Orchestrator` — emitem os mesmos
 * eventos do monitor (`agentId/persona/phase/handoff`) sem gastar crédito.
 *
 * Ao final: confere o `events.jsonl` do workspace e imprime a timeline da HU.
 *
 * Uso:
 *   node scripts/simulate-hu.mjs                 # workspace temporário
 *   node scripts/simulate-hu.mjs --dir <caminho> # usa um repo existente (escreve nele!)
 *   node scripts/simulate-hu.mjs --id HU-SIM-001
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MON-007: tudo que a simulação emite é `simulated` (o monitor esconde por padrão).
process.env.HARNESS_EVENT_SOURCE ??= 'simulated';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--dir');
const idIdx = args.indexOf('--id');
const HU = idIdx >= 0 ? args[idIdx + 1] : 'HU-SIM-001';
const TEMP = dirIdx < 0;
const WS = TEMP ? mkdtempSync(path.join(tmpdir(), 'harness-hu-')) : path.resolve(args[dirIdx + 1]);

const { EventBus, defaultEventLogPath, centralEventLogPath, readEventLines, readCentralEventLines, stageTransitionEvent, nextStageTransition, rememberStage } =
  await import(path.join(RAIZ, 'dist', 'core', 'AgentEvent.js'));
const { Orchestrator } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));

const log = (m) => console.log(`  ${m}`);
const run = (...a) => {
  try {
    const out = execFileSync(process.execPath, [CLI, ...a, '--dir', WS], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '') + String(e.stderr || '') };
  }
};

// ── workspace temporário: contexto mínimo + readiness que passa ────────────
function garantirContexto() {
  mkdirSync(path.join(WS, '.harness'), { recursive: true });
  const ctx = path.join(WS, '.harness', 'context.json');
  if (!existsSync(ctx)) {
    writeFileSync(ctx, JSON.stringify({
      workspaceRoot: WS,
      verification: { readiness: { command: 'node -e "process.exit(0)"' } },
      lintCommand: 'node --check', testCommand: 'node --test',
    }, null, 2));
  }
  if (!existsSync(path.join(WS, 'AGENTS.md'))) writeFileSync(path.join(WS, 'AGENTS.md'), '# AGENTS (HU simulada)\n', 'utf8');
}
// Sempre garante um contexto mínimo (em --dir só cria se faltar; não sobrescreve um repo real).
garantirContexto();
log(`workspace: ${WS} · HU=${HU}`);

// ── etapas de LLM com provider FAKE (0 crédito), no mesmo EventBus do monitor
// CENTRALIZADO: o monitor é um só (qualquer projeto) + espelho no ws.
const bus = new EventBus(defaultEventLogPath(WS), { centralCwd: WS });
const fakeProvider = { name: 'fake', async completion() { return { type: 'text', text: 'ok' }; } };
const orchestrator = new Orchestrator();
const task = { id: HU, description: `HU simulada ${HU}`, status: 'planned', filesChanged: [] };
const taskMemory = { appendTrace: async () => undefined };

async function llmStage(stage, persona, specialists) {
  // transição de etapa: start (o avatar viaja da sala anterior para esta)
  const tr = nextStageTransition(WS, HU, stage);
  bus.emitAgent(stageTransitionEvent({ traceId: HU, from: tr.from, to: tr.to, state: 'start', actor: 'agent' }));
  rememberStage(WS, HU, stage);
  const opts = {
    provider: fakeProvider, systemPrompt: 's', userTask: 't', persona, stage,
    taskMemory, task, mcp: { start: async () => [], killAll: async () => undefined },
    registry: { isToolApproved: () => ({ approved: true }), list: () => [] },
    model: 'fake-model', enableTools: false, maxIterations: 1, events: bus, traceId: HU,
  };
  if (specialists.length) await orchestrator.runFanOut(opts, specialists.map((p) => ({ persona: p, systemPrompt: 's' })), false);
  else await orchestrator.run(opts);
  bus.emitAgent(stageTransitionEvent({ traceId: HU, from: tr.from, to: tr.to, state: 'done', actor: 'agent' }));
  log(`etapa LLM (fake): ${stage}`);
}

// ── 1) SPEC: cria o skeleton + draft (LLM fake) + review + aprovação humana ──
const rNew = run('spec', 'new', HU, 'Simulação de HU pelo fluxo completo', '--tipo', 'User Story');
log(`spec new: ${rNew.ok ? 'ok' : 'FALHOU\n' + rNew.out}`);

await llmStage('spec', 'project-manager', ['estimation-analyst']);
const rReview = run('spec', 'review', HU);
log(`spec review: ${rReview.ok ? 'ok' : 'FALHOU'}`);
const rApprove = run('spec', 'approve', HU, '--por', 'Ana Karla <ana@exemplo.test>');
log(`spec approve (humano 👤): ${rApprove.ok ? 'ok' : 'FALHOU\n' + rApprove.out}`);

// ── 2) PLAN: draft (LLM fake) + create/verify ───────────────────────────────
await llmStage('plan', 'project-manager', ['estimation-analyst']);
const rPlanCreate = run('plan', 'create', HU);
log(`plan create: ${rPlanCreate.ok ? 'ok' : 'FALHOU'}`);
const rPlanVerify = run('plan', 'verify', HU);
log(`plan verify: ${rPlanVerify.ok ? 'ok' : 'FALHOU'}`);

// ── 3) CODE: developer + fan-out (test-engineer, code-reviewer) ─────────────
await llmStage('code', 'developer', ['test-engineer', 'code-reviewer']);

// ── 4) QA: test-engineer + revisores ────────────────────────────────────────
await llmStage('qa', 'test-engineer', ['code-reviewer', 'security-auditor', 'architecture-reviewer']);

// ── 5) REVIEW: code-reviewer + revisores ────────────────────────────────────
await llmStage('review', 'code-reviewer', ['security-auditor', 'architecture-reviewer']);

// ── 6) SHIP: developer + revisores ──────────────────────────────────────────
await llmStage('ship', 'developer', ['code-reviewer', 'security-auditor']);

// ── 7) VALIDAÇÃO: `ai verify ready <HU>` (harness) → feature validada ───────
const rReady = run('verify', 'ready', HU);
log(`verify ready (harness): ${rReady.ok ? 'ok' : 'FALHOU\n' + rReady.out}`);

// ── conferência: timeline da HU no events.jsonl ────────────────────────────
// Lê do CENTRAL (SSOT) — o mesmo que o dashboard lê — com fallback para o ws.
const todosEventos = readCentralEventLines().length ? readCentralEventLines() : readEventLines(defaultEventLogPath(WS));
const eventos = todosEventos.filter((e) => e.traceId === HU);
const etapas = eventos.filter((e) => e.stage);
const timeline = [...new Set(etapas.filter((e) => e.stage.state !== 'done').map((e) => e.stage.to))];
const fases = [...new Set(eventos.filter((e) => !e.stage).map((e) => e.phase))];
const personas = [...new Set(eventos.filter((e) => !e.stage).map((e) => e.persona))];

console.log('\n═══ TIMELINE DA HU (' + HU + ') ═══');
for (const e of etapas) {
  const st = e.stage;
  const ator = e.actor === 'human' ? '👤 humano' : e.actor === 'harness' ? '🤖 harness' : 'agent';
  console.log(`  ${st.state.padEnd(9)} ${st.from.padEnd(7)} → ${st.to.padEnd(10)} ${ator}`);
}
console.log(`\n  eventos da HU: ${eventos.length} · transições: ${etapas.length}`);
console.log(`  etapas: ${timeline.join(' → ')}`);
console.log(`  fases dos agentes: ${fases.join(', ')}`);
console.log(`  personas: ${personas.join(', ')}`);

const temValidated = etapas.some((e) => e.stage.state === 'validated');
const temApproved = etapas.some((e) => e.stage.state === 'approved' && e.actor === 'human');
const temAgentDone = etapas.some((e) => e.stage.state === 'done');
console.log(`\n  aprovação humana: ${temApproved ? 'SIM' : 'NAO'} · etapas concluídas: ${temAgentDone ? 'SIM' : 'NAO'} · validada: ${temValidated ? 'SIM' : 'NAO'}`);
console.log(temApproved && temAgentDone && temValidated ? '\n✓ fluxo completo da HU OK' : '\n✗ fluxo incompleto');

console.log(`\n  log CENTRAL (qualquer dashboard lê): ${centralEventLogPath()}`);
console.log(`  project=${path.basename(WS)} · abra: ai ops dashboard  →  http://127.0.0.1:4317/#/office (ou http://127.0.0.1:3000/ redireciona)`);
if (TEMP) console.log(`  (workspace temporário: ${WS})`);

process.exit(temApproved && temAgentDone && temValidated ? 0 : 1);
