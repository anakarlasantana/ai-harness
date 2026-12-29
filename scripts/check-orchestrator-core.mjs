#!/usr/bin/env node
/**
 * check-orchestrator-core.mjs — U3 (PHASE-00) T-GAP-01/03: caracteriza o
 * Orchestrator (loop ReAct, reserva de modelo, teto, MCP isError).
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

const c = checker('check-orchestrator-core');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-orch-'));

async function harness({ provider, model, modelFallbacks, maxIterations, nativeTool }) {
  const mem = new ExecutionMemory(dir);
  const task = createExecutionRecord('t');
  await mem.update('t', () => {});
  const registry = McpRegistry.load({ cwd: dir, localServers: {} });
  const mcp = new McpManager(registry);
  let tools;
  if (nativeTool) {
    mcp.registerNativeTool({ server: 'harness', name: 'echo', description: 'e', inputSchema: { type: 'object', properties: {} } }, async (args) => ({ eco: args?.msg ?? 'ok' }));
    tools = ['harness.echo'];
  }
  return {
    mem, task, registry, mcp,
    opts: {
      provider, systemPrompt: 'sys', userTask: 'tarefa', persona: 'dev', stage: 'code',
      taskMemory: mem, task, mcp, registry,
      ...(model ? { model } : {}),
      ...(modelFallbacks ? { modelFallbacks } : {}),
      ...(maxIterations ? { maxIterations } : {}),
      ...(tools ? { mcpTools: tools } : {}),
    },
  };
}

// texto -> done
{
  const p = new FakeProvider({ script: [{ text: 'resposta final' }] });
  const { opts } = await harness({ provider: p });
  const r = await new Orchestrator().run(opts);
  c.ok('orchestrator: texto -> done', r.finalText === 'resposta final' && r.hitIterationCap === false, `text=${r.finalText} hits=${r.iterations}`);
}

// tool call -> resultado no historico
{
  const p = new FakeProvider({ script: [{ toolCalls: [{ name: 'harness.echo', arguments: { msg: 'oi' } }] }, { text: 'feito' }] });
  const { opts } = await harness({ provider: p, nativeTool: true });
  const r = await new Orchestrator().run(opts);
  c.ok('orchestrator: tool call executada', r.toolCallsExecuted >= 1 && r.finalText === 'feito', `tools=${r.toolCallsExecuted}`);
}

// reserva de modelo apos model not found, sem consumir iteracao
{
  const p = new FakeProvider({ script: [{ error: { message: 'model not found' } }, { text: 'reserva respondeu' }] });
  const { opts } = await harness({ provider: p, model: 'primario', modelFallbacks: ['reserva'] });
  const r = await new Orchestrator().run(opts);
  c.ok('orchestrator: reserva apos model not found sem consumo extra', r.finalText === 'reserva respondeu' && r.iterations === 1, `iterations=${r.iterations}`);
}

// teto de iteracoes
{
  const p = new FakeProvider({ script: [], fallback: { toolCalls: [{ name: 'harness.echo', arguments: {} }] } });
  const { opts } = await harness({ provider: p, nativeTool: true, maxIterations: 3 });
  const r = await new Orchestrator().run(opts);
  c.ok('orchestrator: teto de iteracoes', r.hitIterationCap === true && r.iterations === 3, `hits=${r.iterations}`);
}

// erro 401 nao troca de modelo
{
  const p = new FakeProvider({ script: [{ error: { status: 401, message: 'unauthorized' } }] });
  const { opts } = await harness({ provider: p, model: 'primario', modelFallbacks: ['reserva'] });
  const r = await new Orchestrator().run(opts);
  c.ok('orchestrator: 401 nao troca de modelo', r.finalText.startsWith('Falha do provedor') && r.iterations === 1, r.finalText.slice(0, 40));
}

// @legacy: tool fora da whitelist executa (sem mcpTools)
{
  const p = new FakeProvider({ script: [{ toolCalls: [{ name: 'harness.echo', arguments: { msg: 'x' } }] }, { text: 'ok' }] });
  const { opts } = await harness({ provider: p, nativeTool: true });
  const r = await new Orchestrator().run(opts);
  c.legacy('AUD-008', 'orchestrator: tool fora da whitelist executa (sem mcpTools)', r.toolCallsExecuted === 1);
}

rmSync(dir, { recursive: true, force: true });
c.end();
