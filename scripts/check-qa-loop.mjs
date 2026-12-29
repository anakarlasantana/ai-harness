#!/usr/bin/env node
/**
 * check-qa-loop.mjs — U3 (PHASE-00) T-GAP-10/11: caracteriza o QALoop.
 *
 * Positivo: passa na 1ª tentativa. Negativo/extremo: falha → correção (runFix
 * cria o marcador) → passa; 3 falhas → `passed:false`; falha registra feedback.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { QALoop } = await import(path.join(RAIZ, 'dist', 'engine', 'QALoop.js'));
const { ExecutionMemory } = await import(path.join(RAIZ, 'dist', 'memory', 'ExecutionMemory.js'));
const { createExecutionRecord } = await import(path.join(RAIZ, 'dist', 'core', 'ExecutionRecord.js'));

const c = checker('check-qa-loop');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-qa-'));
const mem = new ExecutionMemory(dir);

// task/stack/provedor fictícios (QALoop só usa stack.{lintCmd,testCmd} e runFix)
function boot(taskId) {
  const task = createExecutionRecord(taskId);
  return { task, taskId };
}

// ── passa na 1ª ──────────────────────────────────────────────────────────────
{
  const { task, taskId } = boot('q1');
  await mem.update(taskId, () => {});
  const loop = new QALoop();
  const r = await loop.run({
    cwd: dir,
    provider: {},
    orchestrator: {},
    taskMemory: mem,
    task,
    stack: { testCmd: 'node -e "process.exit(0)"' },
    systemPrompt: 's',
    maxAttempts: 3,
  });
  c.ok('QALoop: passa na 1ª', r.passed === true && r.attempts === 1, `passed=${r.passed} attempts=${r.attempts}`);
}

// ── falha → correção (runFix) → passa ────────────────────────────────────────
{
  const marcador = path.join(dir, 'corrigido.flag');
  const { task, taskId } = boot('q2');
  await mem.update(taskId, () => {});
  const loop = new QALoop();
  let fixChamado = false;
  const r = await loop.run({
    cwd: dir,
    provider: {},
    orchestrator: {},
    taskMemory: mem,
    task,
    // testCmd falha até o marcador existir; runFix cria o marcador (= correção).
    stack: { testCmd: `node -e "require('fs').existsSync('${marcador}') ? process.exit(0) : process.exit(1)"` },
    systemPrompt: 's',
    maxAttempts: 3,
    runFix: async () => {
      fixChamado = true;
      await import('node:fs').then((fs) => fs.writeFileSync(marcador, 'ok'));
      return 'criado marcador';
    },
  });
  c.ok('QALoop: falha → runFix chamado → passa', fixChamado === true && r.passed === true, `fix=${fixChamado} passed=${r.passed} attempts=${r.attempts}`);
}

// ── 3 falhas → passed:false + feedback registrado ────────────────────────────
{
  const { task, taskId } = boot('q3');
  await mem.update(taskId, () => {});
  const loop = new QALoop();
  const r = await loop.run({
    cwd: dir,
    provider: {},
    orchestrator: {},
    taskMemory: mem,
    task,
    stack: { testCmd: 'node -e "process.exit(1)"' },
    systemPrompt: 's',
    maxAttempts: 3,
    runFix: async () => 'nada',
  });
  c.ok('QALoop: 3 falhas → passed:false', r.passed === false && r.attempts === 3, `passed=${r.passed} attempts=${r.attempts}`);
  const t = await mem.load(taskId);
  c.ok('QALoop: falha registrada no qaFeedbackHistory', (t?.qaFeedbackHistory?.length ?? 0) > 0, `${t?.qaFeedbackHistory?.length} feedback(s)`);
}

rmSync(dir, { recursive: true, force: true });
c.end();
