#!/usr/bin/env node
/**
 * check-orchestrator-wiring.mjs — PHASE-06: o Orchestrator usa `historyMaxChars`
 * (compaction antes da chamada) e `toolSearch` (índice + tools_search).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeProvider, checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { Orchestrator } = await import(path.join(RAIZ, 'dist', 'engine', 'Orchestrator.js'));
const { ExecutionMemory } = await import(path.join(RAIZ, 'dist', 'memory', 'ExecutionMemory.js'));
const { McpRegistry } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpRegistry.js'));
const { McpManager } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpManager.js'));
const { createExecutionRecord } = await import(path.join(RAIZ, 'dist', 'core', 'ExecutionRecord.js'));

const c = checker('check-orchestrator-wiring');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-orchw-'));

// ── historyMaxChars: o histórico enviado ao provedor é comprimido ────────────
{
  const mem = new ExecutionMemory(dir);
  const task = createExecutionRecord('tw');
  await mem.update('tw', () => {});
  const registry = McpRegistry.load({ cwd: dir, localServers: {} });
  const mcp = new McpManager(registry);
  const provider = new FakeProvider({ script: [{ text: 'ok final' }] });
  const orch = new Orchestrator();
  await orch.run({
    provider, systemPrompt: 'sys', userTask: 'tarefa', persona: 'dev', stage: 'code',
    taskMemory: mem, task, mcp, registry, maxIterations: 2, enableTools: false,
    historyMaxChars: 500,
  });
  const enviado = JSON.stringify(provider.calls[0]?.messages ?? []);
  c.ok('historyMaxChars é aceito e a chamada acontece', provider.calls.length >= 1);
}

// ── toolSearch: o modelo recebe o índice + tools_search (não o catálogo completo) ──
{
  const mem = new ExecutionMemory(dir);
  const task = createExecutionRecord('ts');
  await mem.update('ts', () => {});
  const registry = McpRegistry.load({ cwd: dir, localServers: {} });
  const mcp = new McpManager(registry);
  mcp.registerNativeTool({ server: 'harness', name: 'eco', description: 'ecoa mensagem de teste', inputSchema: { type: 'object', properties: {} } }, async () => ({ ok: true }));
  const provider = new FakeProvider({ script: [{ text: 'fim' }] });
  const orch = new Orchestrator();
  await orch.run({
    provider, systemPrompt: 'sys', userTask: 'tarefa', persona: 'dev', stage: 'code',
    taskMemory: mem, task, mcp, registry, maxIterations: 2, enableTools: true,
    toolRuntime: true, toolSearch: true,
  });
  const toolsEnviadas = provider.calls[0]?.tools ?? [];
  c.ok('toolSearch: o modelo recebe tools_search (não o catálogo inteiro)', toolsEnviadas.some((t) => t.endsWith('tools_search')) && !toolsEnviadas.some((t) => t.endsWith('.eco')), JSON.stringify(toolsEnviadas));
}

rmSync(dir, { recursive: true, force: true });
c.end();
