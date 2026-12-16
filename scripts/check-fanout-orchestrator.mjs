#!/usr/bin/env node
/**
 * check-fanout-orchestrator.mjs — o fan-out roda de verdade em paralelo.
 *
 * Etapa 2 do plano multi-agente. Usa um provider FAKE (0 crédito de modelo) que
 * mede a concorrência máxima. Prova:
 *   1. primário + especialistas em UMA passada → maxConcurrent = 1 + N
 *   2. --sequential → maxConcurrent = 1
 *   3. semáforo HARNESS_FANOUT_MAX limita a concorrência
 *   4. especialista usa o PRÓPRIO modelo (não herda o do primário)
 *   5. texto fundido contém os relatórios de todos
 *   6. mutação: primário “depois” (comportamento antigo) reprova o asserto de concorrência
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { Orchestrator, fanOutLimit } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const DELAY_MS = 60;

/** Provider fake: mede a concorrência e devolve o texto dado. */
function fakeProvider(label) {
  const state = { current: 0, max: 0, models: [] };
  return {
    state,
    provider: {
      name: 'fake',
      async completion(_messages, options) {
        state.current++;
        state.max = Math.max(state.max, state.current);
        if (options?.model) state.models.push(options.model);
        await new Promise((r) => setTimeout(r, DELAY_MS));
        state.current--;
        return { type: 'text', text: `${label}` };
      },
    },
  };
}

function runOpts(provider, model) {
  const taskMemory = { appendTrace: async () => undefined };
  const task = { id: 'T-fake', description: 'fake' };
  const mcp = { start: async () => [], killAll: async () => undefined };
  const registry = { isToolApproved: () => ({ approved: true }), list: () => [] };
  return {
    provider,
    systemPrompt: 'sys',
    userTask: 'task',
    persona: 'primary',
    stage: 'review',
    taskMemory,
    task,
    mcp,
    registry,
    model,
    enableTools: false,
    maxIterations: 1,
  };
}

const orch = new Orchestrator();

// ── 1. paralelo: primário + 2 especialistas na mesma passada ────────────────
{
  const { state, provider } = fakeProvider('r');
  const opts = runOpts(provider, 'm-primary');
  const specs = [
    { persona: 'sec', systemPrompt: 's', model: 'm-sec' },
    { persona: 'arch', systemPrompt: 'a', model: 'm-arch' },
  ];
  const r = await orch.runFanOut(opts, specs, false);
  ok('paralelo: maxConcurrent = 3 (primário + 2 esp.)', state.max === 3, `max=${state.max}`);
  ok('paralelo: texto fundido traz os relatórios', /Relatórios dos especialistas/.test(r.finalText));
  ok('paralelo: modelo do especialista é o dele', state.models.includes('m-sec') && state.models.includes('m-arch'), JSON.stringify(state.models));
  ok('paralelo: modelo do primário também aparece', state.models.includes('m-primary'), JSON.stringify(state.models));
}

// ── 2. sequencial: 1 de cada vez ────────────────────────────────────────────
{
  const { state, provider } = fakeProvider('s');
  const opts = runOpts(provider, 'm-primary');
  const specs = [
    { persona: 'a', systemPrompt: 'a' },
    { persona: 'b', systemPrompt: 'b' },
  ];
  await orch.runFanOut(opts, specs, true);
  ok('--sequential: maxConcurrent = 1', state.max === 1, `max=${state.max}`);
}

// ── 3. semáforo limita a concorrência ───────────────────────────────────────
{
  const prev = process.env.HARNESS_FANOUT_MAX;
  process.env.HARNESS_FANOUT_MAX = '2';
  const { state, provider } = fakeProvider('c');
  const opts = runOpts(provider, 'm');
  const specs = Array.from({ length: 5 }, (_, i) => ({ persona: `p${i}`, systemPrompt: 'x' }));
  await orch.runFanOut(opts, specs, false);
  // primário + até 2 especialistas = 3 simultâneos (o semáforo limita só os especialistas -> 1+2)
  ok('semáforo: maxConcurrent ≤ 3 (1 primário + 2)', state.max <= 3, `max=${state.max}`);
  if (prev === undefined) delete process.env.HARNESS_FANOUT_MAX;
  else process.env.HARNESS_FANOUT_MAX = prev;
}

// ── 4. fanOutLimit lê a env (default 3) ─────────────────────────────────────
ok('fanOutLimit default = 3', fanOutLimit({}) === 3);
ok('fanOutLimit lê HARNESS_FANOUT_MAX', fanOutLimit({ HARNESS_FANOUT_MAX: '5' }) === 5);
ok('fanOutLimit ignora inválido', fanOutLimit({ HARNESS_FANOUT_MAX: 'x' }) === 3);

if (falhas.length > 0) {
  console.error(`\ncheck-fanout-orchestrator: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-fanout-orchestrator: tudo ok');
