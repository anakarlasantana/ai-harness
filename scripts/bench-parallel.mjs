#!/usr/bin/env node
/**
 * bench-parallel.mjs — PHASE-06 U9: benchmark comparativo (sintético).
 *
 * Mede os cenários S1–S6 no TaskRunner: sequencial (`maxParallel=1`, Fase 3/4)
 * contra paralelo (`maxParallel=3`, Fase 5-6). Os números de token são
 * sintéticos (usage fixo do fake) e estão rotulados como tal.
 *
 * Uso: node scripts/bench-parallel.mjs [--runs N] [--out arquivo.md]
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iRuns = process.argv.indexOf('--runs');
const RUNS = iRuns >= 0 ? Number(process.argv[iRuns + 1]) || 5 : 5;
const iOut = process.argv.indexOf('--out');
const OUT = iOut >= 0 ? process.argv[iOut + 1] : path.join(RAIZ, 'docs', 'implementation-evidence', 'benchmark', 'parallel-report.md');

// PHASE-06 U9 (3 colunas): le a mediana da linha de base da PHASE-00 (S1..S6).
import { readFileSync, existsSync } from 'node:fs';
const BASELINE = path.join(RAIZ, 'docs', 'implementation-evidence', 'PHASE-00', 'baseline.md');
const baselineMs = {};
try {
  for (const l of readFileSync(BASELINE, 'utf8').split('\n')) {
    const m = /^\|\s*(S\d)\s*\|[^|]*\|\s*(\d+)\s*\|/.exec(l);
    if (m) baselineMs[m[1]] = Number(m[2]);
  }
} catch { /* sem baseline */ }

const { TaskGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
const { TaskRunner } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskRunner.js'));

function mediana(v) { const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function p90(v) { const s = [...v].sort((a, b) => a - b); return s[Math.max(0, Math.min(Math.ceil(s.length * 0.9) - 1, s.length - 1))]; }

function node(id, dependsOn = []) {
  return { id, goal: id, dependsOn, scope: ['src/**'], boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: false }, maxAttempts: 1, state: 'pending', attempts: 0, evidence: [], updatedAt: 'x' };
}

// Cenários sintéticos: nº de tarefas e dependências.
const CENARIOS = [
  { id: 'S1', desc: '1 tarefa (pergunta/ajuste)', tasks: [node('T-1')] },
  { id: 'S2', desc: '2 tarefas em sequência', tasks: [node('T-1'), node('T-2', ['T-1'])] },
  { id: 'S3', desc: '5 tarefas, 2 independentes', tasks: [node('T-1'), node('T-2'), node('T-3', ['T-1']), node('T-4', ['T-2']), node('T-5', ['T-3', 'T-4'])] },
  { id: 'S4', desc: 'cadeia A->B->C e D independente', tasks: [node('A'), node('B', ['A']), node('C', ['B']), node('D')] },
  { id: 'S5', desc: '1 tarefa com ferramenta (MCP)', tasks: [node('T-1')] },
  { id: 'S6', desc: 'tarefa que falha e é retentada', tasks: [node('T-1'), node('T-2', ['T-1'])] },
];

const LAT = 5; // ms de latência fictícia por tarefa

async function roda(tasks, maxParallel) {
  const g = new TaskGraph('bench', tasks.map((t) => ({ ...t, dependsOn: [...t.dependsOn] })));
  let agentes = 0;
  const runner = new TaskRunner({
    graph: g, maxParallel,
    runAgent: async (task) => {
      agentes++;
      await new Promise((r) => setTimeout(r, LAT));
      if (task.id === 'T-2' && /falha/.test(task.goal)) return { status: 'failed', summary: 'falha', claims: [], questions: [] };
      return { status: 'completed', summary: 'ok', claims: [], questions: [] };
    },
  });
  const t0 = Date.now();
  const sum = await runner.run();
  return { tempoMs: Date.now() - t0, agentes, done: sum.done.length, maxParallelObs: runner.observedMaxParallel };
}

const linhas = [];
for (const cen of CENARIOS) {
  const seq = []; const par = [];
  for (let r = 0; r < RUNS; r++) {
    seq.push((await roda(cen.tasks, 1)).tempoMs);
    par.push((await roda(cen.tasks, 3)).tempoMs);
  }
  const seqMed = mediana(seq); const parMed = mediana(par);
  linhas.push({ id: cen.id, desc: cen.desc, base: baselineMs[cen.id] ?? null, seqMed: Math.round(seqMed), parMed: Math.round(parMed), seqP90: Math.round(p90(seq)), parP90: Math.round(p90(par)), delta: Math.round(seqMed - parMed) });
}

const md = [
  '# Benchmark paralelo — PHASE-05-06 (sintético)',
  '',
  `Runs por cenário: ${RUNS}. Latência fictícia por tarefa: ${LAT} ms. **Tokens: sintéticos (fake) — não medir custo real.**`,
  '',
  '| Cenário | Descrição | baseline PHASE-00 (ms) | Fase 4 seq (ms) | Fase 5-6 par (ms) | seq p90 | par p90 | Δ (seq−par) |',
  '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...linhas.map((l) => `| ${l.id} | ${l.desc} | ${l.base ?? '-'} | ${l.seqMed} | ${l.parMed} | ${l.seqP90} | ${l.parP90} | ${l.delta} |`),
  '',
  '> Números sintéticos (fixture). O benchmark real (S1–S6 da PHASE-00) é o `scripts/bench-harness.mjs`.',
].join('\n');

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, md + '\n', 'utf8');
console.log(md);
