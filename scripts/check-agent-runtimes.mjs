#!/usr/bin/env node
/**
 * check-agent-runtimes.mjs — PHASE-04 U3: runtimes de agente.
 * InProcessRuntime envolve o executor (mesmo resultado); IsolatedRuntime roda em
 * processo Node (sandbox); CliAgentRuntime registrado como NÃO ENTREGUE (T-SBX-03).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { InProcessRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'InProcessRuntime.js'));
const { IsolatedRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'IsolatedRuntime.js'));
const { CliAgentRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'CliAgentRuntime.js'));

const c = checker('check-agent-runtimes');

const req = { agentId: 'a1', role: 'developer', taskId: 'T-1', goal: 'fazer', systemPrompt: 's', userTask: 'u' };

// ── InProcessRuntime: envolve o executor ──────────────────────────────────────
{
  const rt = new InProcessRuntime(async () => ({ finalText: 'resultado do agente' }));
  const r = await rt.run(req);
  c.ok('InProcessRuntime: devolve TaskResult completed', r.status === 'completed' && r.summary === 'resultado do agente', JSON.stringify(r));
  c.ok('InProcessRuntime: kind é in-process', rt.kind === 'in-process');
  const vazio = await new InProcessRuntime(async () => ({ finalText: '  ' })).run(req);
  c.ok('InProcessRuntime: texto vazio → failed', vazio.status === 'failed');
}

// ── IsolatedRuntime: processo Node (sandbox) ──────────────────────────────────
{
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-rt-'));
  const script = path.join(dir, 'child.mjs');
  writeFileSync(script, `process.stdout.write(JSON.stringify({ status: 'completed', summary: 'filho ok', claims: [], questions: [] }));\n`);
  const rt = new IsolatedRuntime({ bin: process.execPath, args: [script], cwd: dir });
  const r = await rt.run(req);
  c.ok('IsolatedRuntime: processo filho devolve TaskResult', r.status === 'completed' && r.summary === 'filho ok', JSON.stringify(r));
  c.ok('IsolatedRuntime: kind é isolated', rt.kind === 'isolated');
  rmSync(dir, { recursive: true, force: true });
}

// ── CliAgentRuntime: não entregue (T-SBX-03) ──────────────────────────────────
{
  const rt = new CliAgentRuntime();
  const r = await rt.run(req);
  c.ok('CliAgentRuntime: registrado como NÃO ENTREGUE (T-SBX-03)', rt.unavailableReason.includes('T-SBX-03') && r.status === 'failed' && /T-SBX-03/.test(r.summary), r.summary.slice(0, 80));
}

c.end();
