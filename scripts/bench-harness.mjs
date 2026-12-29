#!/usr/bin/env node
/**
 * bench-harness.mjs — U7 (PHASE-00): linha de base sintética (cenários S1–S6).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeProvider } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = (process.argv.indexOf('--out') >= 0 ? process.argv[process.argv.indexOf('--out') + 1] : path.join(RAIZ, 'docs', 'implementation-evidence', 'PHASE-00', 'baseline.md'));
const RUNS = (() => { const i = process.argv.indexOf('--runs'); const n = i >= 0 ? Number(process.argv[i + 1]) : 5; return Number.isFinite(n) && n > 0 ? n : 5; })();

const CENARIOS = [
  { id: 'S1', desc: 'pergunta onde fica X / ajuste de 1 arquivo', latMs: 5, steps: [{ text: 'resposta S1' }] },
  { id: 'S2', desc: 'spec com 2 tarefas sequenciais (codigo e teste)', latMs: 5, steps: [{ text: 'plan S2' }, { text: 'code S2' }] },
  { id: 'S3', desc: '5 tarefas, 2 independentes (front e back)', latMs: 5, steps: [{ text: 't1' }, { text: 't2' }, { text: 't3' }, { text: 't4' }, { text: 't5' }] },
  { id: 'S4', desc: 'cadeia A->B->C e D independente', latMs: 5, steps: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }] },
  { id: 'S5', desc: 'tarefa que le card e cria comentario (MCP)', latMs: 5, steps: [{ text: 'leu card S5' }] },
  { id: 'S6', desc: 'tarefa B falha 2 vezes e replaneja', latMs: 5, steps: [{ error: { message: 'falha 1' } }, { error: { message: 'falha 2' } }, { text: 'ok S6' }] },
];

function mediana(vals) { const s = [...vals].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function p90(vals) { const s = [...vals].sort((a, b) => a - b); const i = Math.ceil(s.length * 0.9) - 1; return s[Math.max(0, Math.min(i, s.length - 1))]; }

async function rodaCenario(scenario) {
  const { runStageForTest } = await import(path.join(RAIZ, 'dist', 'cli', 'command-registry.js'));
  const { ExecutionMemory } = await import(path.join(RAIZ, 'dist', 'memory', 'ExecutionMemory.js'));
  const { loadEnv } = await import(path.join(RAIZ, 'dist', 'config', 'env.js'));
  const cwd = mkdtempSync(path.join(tmpdir(), 'bench-cen-'));
  mkdirSync(path.join(cwd, '.harness'), { recursive: true });
  writeFileSync(path.join(cwd, '.harness', 'context.json'), '{}');
  const env = loadEnv(cwd); env.cwd = cwd;
  const mem = new ExecutionMemory(cwd);
  const provider = new FakeProvider({ script: scenario.steps.map((s) => ({ ...s, ...(s.text ? { delayMs: scenario.latMs } : {}) })) });
  const t0 = Date.now();
  await runStageForTest({
    env, flags: {}, stage: 'code', taskId: scenario.id, userText: scenario.desc,
    ensureTask: () => mem.update(scenario.id, () => {}),
    deps: { providerFactory: () => provider, now: () => new Date('2026-12-29T12:00:00.000Z') },
  });
  const tempoMs = Date.now() - t0;
  rmSync(cwd, { recursive: true, force: true });
  return { tempoMs, chamadas: provider.calls.length, agentes: 1 };
}

const resultados = {};
for (const cen of CENARIOS) {
  const tempos = []; const chamadas = [];
  for (let r = 0; r < RUNS; r++) { const res = await rodaCenario(cen); tempos.push(res.tempoMs); chamadas.push(res.chamadas); }
  resultados[cen.id] = { desc: cen.desc, tempoMedianaMs: Math.round(mediana(tempos)), tempoP90Ms: Math.round(p90(tempos)), chamadasMediana: Math.round(mediana(chamadas)), agentes: 1 };
}

const audit = (() => {
  try {
    const r = spawnSync('npm', ['audit', '--omit=dev', '--json'], { cwd: RAIZ, encoding: 'utf8' });
    const out = r.stdout || '';
    if (!out.trim()) return 'sem saída (exit=' + r.status + ')';
    const j = JSON.parse(out);
    const meta = j.metadata?.vulnerabilities ?? {};
    const sev = Object.entries(meta).filter(([k]) => ['low', 'moderate', 'high', 'critical'].includes(k)).map(([k, v]) => k + '=' + (v.count ?? v)).join(', ') || '(nenhuma)';
    return 'total=' + (meta.total ?? 0) + ', ' + sev;
  } catch (e) { return 'falha: ' + ((e.message ?? '').toString().slice(0, 120)); }
})();

const deps = (() => {
  try {
    const out = execFileSync('npm', ['ls', '--depth=0', '--json'], { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return Object.keys(JSON.parse(out).dependencies ?? {}).sort().join(', ') || '(nenhuma)';
  } catch { return '(falha)'; }
})();

const linhas = [];
linhas.push('# Linha de base — PHASE 00 (sintética, S1–S6)');
linhas.push('');
linhas.push('- Gerado em: ' + new Date().toISOString());
linhas.push('- Execuções por cenário: ' + RUNS);
linhas.push('');
linhas.push('## Cenários (mediana / p90)');
linhas.push('');
linhas.push('| Cenário | Descrição | Tempo mediana (ms) | Tempo p90 (ms) | Chamadas ao modelo (mediana) | Agentes |');
linhas.push('| :--- | :--- | ---: | ---: | ---: | ---: |');
for (const cen of CENARIOS) { const r = resultados[cen.id]; linhas.push('| ' + cen.id + ' | ' + r.desc + ' | ' + r.tempoMedianaMs + ' | ' + r.tempoP90Ms + ' | ' + r.chamadasMediana + ' | ' + r.agentes + ' |'); }
linhas.push('');
linhas.push('## Estado do ambiente');
linhas.push('');
linhas.push('- `npm audit --omit=dev`: ' + audit);
linhas.push('- Dependências diretas: ' + deps);
linhas.push('');
linhas.push('## Demandas reais (H9)');
linhas.push('');
linhas.push('- **PENDENTE** — depende da decisão H9 (lista de demandas reais + anonimização). Adiada para a FINAL-VALIDATION.');
linhas.push('');

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, linhas.join('\n') + '\n', 'utf8');
console.log('bench-harness: baseline em ' + OUT + ' (' + CENARIOS.length + ' cenários × ' + RUNS + ' execuções)');
