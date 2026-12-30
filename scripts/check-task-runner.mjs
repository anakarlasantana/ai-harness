#!/usr/bin/env node
/**
 * check-task-runner.mjs — PHASE-03 U7: execução sequencial do grafo.
 * P-03: A→B; A falha → B não começa; A blocked; B pending.
 * P-12: `done` não reexecuta (retomada).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';
function gitEnvClean() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }


const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TaskGraph } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskGraph.js'));
const { TaskRunner } = await import(path.join(RAIZ, 'dist', 'runtime', 'TaskRunner.js'));

const c = checker('check-task-runner');

function node(id, dependsOn = []) {
  return {
    id, goal: id, dependsOn, scope: ['src/**'], boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: false }, maxAttempts: 1, state: 'pending', attempts: 0,
    evidence: [], updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

// ── P-03: A→B; A falha → B não começa; A blocked; B pending ──────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B', ['A'])]);
  const chamadas = [];
  const runner = new TaskRunner({
    graph: g,
    runAgent: async (task) => {
      chamadas.push(task.id);
      return { status: 'failed', summary: 'falhou', claims: [], questions: [] };
    },
  });
  const sum = await runner.run();
  c.ok('P-03: A executa e falha → blocked', sum.blocked.includes('A'), JSON.stringify(sum));
  c.ok('P-03: B não começa (pending)', sum.pending.includes('B') && !chamadas.includes('B'), JSON.stringify(chamadas));
  c.ok('P-03: apenas A foi chamado', chamadas.length === 1 && chamadas[0] === 'A');
}

// ── sucesso: A e B rodam em ordem (A done → B ready) ─────────────────────────
{
  const g = new TaskGraph('t', [node('A'), node('B', ['A'])]);
  const ordem = [];
  const runner = new TaskRunner({
    graph: g,
    runAgent: async (task) => {
      ordem.push(task.id);
      return { status: 'completed', summary: 'ok', claims: [], questions: [] };
    },
  });
  const sum = await runner.run();
  c.ok('A e B em ordem → ambos done', sum.done.includes('A') && sum.done.includes('B') && ordem.join(',') === 'A,B', JSON.stringify(ordem));
}

// ── P-12: done não reexecuta (retomada) ──────────────────────────────────────
{
  const g = new TaskGraph('t', [{ ...node('A'), state: 'done' }, node('B', ['A'])]);
  const chamadas = [];
  const runner = new TaskRunner({
    graph: g,
    runAgent: async (task) => {
      chamadas.push(task.id);
      return { status: 'completed', summary: 'ok', claims: [], questions: [] };
    },
  });
  await runner.run();
  c.ok('P-12: done não reexecuta (só B é chamado)', !chamadas.includes('A') && chamadas.includes('B'), JSON.stringify(chamadas));
}

// ── needs_input → awaiting_human ─────────────────────────────────────────────
{
  const g = new TaskGraph('t', [node('A')]);
  const runner = new TaskRunner({
    graph: g,
    runAgent: async () => ({ status: 'needs_input', summary: 'preciso de input', claims: [], questions: ['q?'] }),
  });
  const sum = await runner.run();
  c.ok('needs_input → awaiting_human (não blocked)', g.get('A').state === 'awaiting_human' && !sum.blocked.includes('A'), g.get('A').state);
}

// ── cancelamento ──────────────────────────────────────────────────────────────
{
  const g = new TaskGraph('t', [node('A')]);
  const runner = new TaskRunner({
    graph: g,
    runAgent: async (_t, signal) => {
      runner.cancel();
      await Promise.resolve();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    },
  });
  const sum = await runner.run();
  c.ok('cancelamento → cancelled', sum.cancelled.includes('A'), JSON.stringify(sum));
}

// ── retry: falha na verificação → retry → re-despacha (sem tarefa fantasma) ────
{
  const g = new TaskGraph('t', [node('A')]);
  // maxAttempts > 1 para permitir retry
  g.get('A').maxAttempts = 2;
  let tentativas = 0;
  let verificacoes = 0;
  // usa um verificador que falha a 1a vez e passa depois
  const { VerificationEngine } = await import(path.join(RAIZ, 'dist', 'runtime', 'VerificationEngine.js'));
  const real = new VerificationEngine();
  const stub = { verify: async (input) => { verificacoes++; if (verificacoes === 1) return { ok: false, reason: 'out_of_scope', detail: '1a', filesChanged: [] }; return real.verify(input); } };
  const runner2 = new TaskRunner({ graph: g, verification: stub, runAgent: async () => { tentativas++; return { status: 'completed', summary: 'ok', claims: [], questions: [] }; } });
  const sum = await runner2.run();
  c.ok('retry: falha na verificação → retry → re-despacha → done (sem fantasma)', sum.done.includes('A') && tentativas === 2 && g.get('A').state === 'done', `tentativas=${tentativas} state=${g.get('A').state} sum=${JSON.stringify(sum)}`);
}

c.end();
