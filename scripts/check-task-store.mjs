#!/usr/bin/env node
/**
 * check-task-store.mjs — PHASE-03 U2: checkpoint atômico do grafo.
 * Positivo: save → load roundtrip preserva estado.
 * Negativo: um `.tmp` órfão (processo morto no meio) não é lido; o grafo
 * legível anterior permanece.
 */
import { mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';
function gitEnvClean() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }


const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
const { TaskStore, graphFile, runDir } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskStore.js'));

const c = checker('check-task-store');
const home = mkdtempSync(path.join(tmpdir(), 'harness-store-'));

function node(id, state = 'pending') {
  return { id, goal: id, dependsOn: [], scope: ['src/**'], boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 2, state, attempts: 0, evidence: [], updatedAt: '2026-12-30T00:00:00.000Z' };
}

const store = new TaskStore('proj', 'trace1', home);
const g = new TaskGraph('trace1', [node('A', 'ready')]);

// ── roundtrip ────────────────────────────────────────────────────────────────
const fp = store.save(g);
c.ok('save devolve o path do graph.json', fp === graphFile('proj', 'trace1', home) && existsSync(fp));
const lido = store.load();
c.ok('load devolve o grafo com o mesmo estado', lido !== null && lido.get('A').state === 'ready');

// ── `.tmp` órfão não é lido (morte no meio da gravação) ─────────────────────
{
  const dir = runDir('proj', 'trace1', home);
  writeFileSync(path.join(dir, `graph.json.999.abc.tmp`), '{"v":1,"trace":"trace1","tasks":[{"id":"X"', 'utf8');
  const lido2 = store.load();
  c.ok('grafo legível anterior permanece com .tmp órfão', lido2 !== null && lido2.get('A').state === 'ready');
  c.ok('o .tmp órfão não vira o grafo', !lido2.all().some((t) => t.id === 'X'));
}

// ── gravação atômica: nenhum `.tmp` sobra depois do save ────────────────────
{
  // limpa o .tmp orfao criado no teste anterior
  const d0 = runDir('proj', 'trace1', home);
  for (const f of readdirSync(d0)) if (f.endsWith('.tmp')) rmSync(path.join(d0, f), { force: true });
  store.save(g);
  const dir = runDir('proj', 'trace1', home);
  const tmps = readdirSync(dir).filter((f) => f.endsWith('.tmp') && f.startsWith('graph.json.'));
  c.ok('nenhum .tmp sobra depois do save', tmps.length === 0, tmps.join(','));
}

// ── load de grafo inexistente → null ────────────────────────────────────────
{
  const s2 = new TaskStore('proj', 'nao-existe', home);
  c.ok('load de trace inexistente → null', s2.load() === null);
}

rmSync(home, { recursive: true, force: true });
c.end();
