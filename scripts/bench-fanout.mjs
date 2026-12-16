#!/usr/bin/env node
/**
 * bench-fanout.mjs — simulação comparativa de tempo e custo do fan-out (0 crédito).
 *
 * Etapa 5 do plano multi-agente. Usa um provider FAKE com latência configurável e
 * compara, por etapa:
 *   - ANTES: só review/ship com fan-out (especialistas depois do primário)
 *   - DEPOIS: spec/qa/review/ship com fan-out (primário em paralelo)
 *
 * Imprime: etapa · agentes · modo · wall-time · nº chamadas · crédito esperado.
 * Sem tocar em modelo real: `creditFor` lê `agents.credits` do alvo.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { Orchestrator } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));
const { STAGE_CONFIG } = await import(path.join(RAIZ, 'dist', 'context', 'stages.js'));

// Lê `agents.credits` do alvo (o IN), se existir; senão default 1.
const IN = path.resolve(RAIZ, '..', 'IN');
let credits = {};
let agentsCfg = {};
try {
  const raw = readFileSync(path.join(IN, '.harness', 'context.json'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '').replace(/\s+\/\/[^"\n]*$/gm, '');
  const cfg = JSON.parse(raw);
  credits = cfg.agents?.credits ?? {};
  agentsCfg = cfg.agents?.byStage ?? {};
} catch { /* sem alvo: usa default */ }

const LATENCIA_MS = Number(process.env.BENCH_LATENCA_MS ?? 120);
const AGENTES = ['spec', 'qa', 'review', 'ship'];

function fakeProvider() {
  return {
    name: 'fake',
    async completion() {
      await new Promise((r) => setTimeout(r, LATENCIA_MS));
      return { type: 'text', text: 'ok' };
    },
  };
}

function runOpts(stage) {
  return {
    provider: fakeProvider(),
    systemPrompt: 's', userTask: 't', persona: 'primary', stage,
    taskMemory: { appendTrace: async () => undefined },
    task: { id: 'bench', description: '' },
    mcp: { start: async () => [], killAll: async () => undefined },
    registry: { isToolApproved: () => ({ approved: true }), list: () => [] },
    model: agentsCfg[stage]?.model ?? 'modelo',
    enableTools: false,
    maxIterations: 1,
  };
}

function specsFor(stage) {
  const paths = STAGE_CONFIG[stage]?.specialists ?? [];
  const cfgSpecs = agentsCfg[stage]?.specialists ?? [];
  return paths.map((p) => {
    const persona = p.split('/').pop().replace(/\.json$/, '');
    const c = cfgSpecs.find((s) => s.agent === persona);
    return { persona, systemPrompt: 'esp', ...(c?.model ? { model: c.model } : {}) };
  });
}

function credito(agent) {
  return credits[agent] ?? 1;
}

async function medir(stage, opts) {
  const orch = new Orchestrator();
  const specs = specsFor(stage);
  const t0 = Date.now();
  if (specs.length === 0) await orch.run(opts);
  else await orch.runFanOut(opts, specs, process.env.BENCH_SEQUENCIAL === '1');
  const ms = Date.now() - t0;
  const modelos = [opts.model, ...specs.map((s) => s.model ?? opts.model)];
  const custo = modelos.reduce((a, m) => a + credito(m), 0);
  return { stage, agentes: 1 + specs.length, modo: specs.length ? 'fan-out' : 'serial', ms, chamadas: 1 + specs.length, custo };
}

const linhas = [];
for (const st of AGENTES) linhas.push(await medir(st, runOpts(st)));

console.log(`\nBENCH fan-out (provider fake, latência ${LATENCIA_MS}ms/agente)`);
console.log('  etapa   agentes modo     wall-time  chamadas  crédito(esp.)');
for (const l of linhas) {
  console.log(
    `  ${l.stage.padEnd(7)} ${String(l.agentes).padEnd(7)} ${l.modo.padEnd(8)} ${String(l.ms + 'ms').padEnd(10)} ${String(l.chamadas).padEnd(9)} ${l.custo.toFixed(2)}`,
  );
}
const totalMs = linhas.reduce((a, l) => a + l.ms, 0);
const totalCred = linhas.reduce((a, l) => a + l.custo, 0);
console.log(`  TOTAL   —       —        ${totalMs}ms      —         ${totalCred.toFixed(2)}`);
console.log('\n(0 crédito de modelo: provider fake)');
