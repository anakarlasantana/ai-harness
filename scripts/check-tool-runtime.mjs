#!/usr/bin/env node
/**
 * check-tool-runtime.mjs — PHASE-02 U7: o caminho único e a busca estática.
 *
 * Critério 1: não há `callTool(`/`client.callTool`/`mcp.callTool` fora de
 * `src/tools/adapters/` (e o próprio `McpManager`/`McpClient`/`McpAdapter` —
 * o primitivo do SDK). O Orchestrator usa `ToolExecutor`.
 * Critério 6: o catálogo filtrado pela concessão é o mesmo (mesma lista de
 * ToolDefinition) para qualquer provedor.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const c = checker('check-tool-runtime');

function walk(d, a = []) {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) walk(p, a);
    else if (p.endsWith('.ts')) a.push(p);
  }
  return a;
}

// ── critério 1: callTool fora de src/tools/adapters/ (+ primitivos permitidos) ─
const permitido = (rel) =>
  rel.startsWith('src/tools/adapters/') ||
  rel === 'src/mcp/McpClient.ts' ||
  rel === 'src/mcp/McpManager.ts' ||
  rel === 'src/tools/ToolRuntimeCompat.ts';

const violacoes = [];
for (const f of walk(path.join(RAIZ, 'src'))) {
  const rel = path.relative(RAIZ, f).split(path.sep).join('/');
  if (permitido(rel)) continue;
  const txt = readFileSync(f, 'utf8');
  // método de um cliente/MCP: `x.callTool(` (o callback injetado `callTool(...)` de
  // AzureCards é contrato de injeção, não chamada direta a um servidor).
  if (/\.callTool\s*\(/.test(txt)) violacoes.push(rel);
}
c.ok('critério 1: nenhum callTool fora de src/tools/adapters/ (e primitivos)', violacoes.length === 0, violacoes.join(', '));

// ── o Orchestrator usa o ToolExecutor ─────────────────────────────────────────
{
  const orch = readFileSync(path.join(RAIZ, 'src', 'engine', 'Orchestrator.ts'), 'utf8');
  c.ok('Orchestrator usa ToolExecutor no caminho único', orch.includes('toolExecutor.execute(') && orch.includes('catalogFor('));
  c.ok('Orchestrator mantém o caminho compatível sem toolExecutor', orch.includes('opts.registry.isToolApproved'));
}

// ── critério 6: catálogo igual para qualquer provedor ────────────────────────
{
  const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
  const { ToolExecutor } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolExecutor.js'));
  const { ToolPermissionEngine } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolPermissionEngine.js'));
  const reg = new ToolRegistry();
  reg.register({ id: 'srv.get_a', source: 'mcp', origin: { server: 'srv' } });
  reg.register({ id: 'srv.update_b', source: 'mcp', origin: { server: 'srv' } });
  reg.register({ id: 'outro.get_c', source: 'mcp', origin: { server: 'outro' } });
  const exec = new ToolExecutor({ registry: reg, permission: new ToolPermissionEngine() });
  const grant = { allow: ['srv.*'], effects: ['read'], scopesRequired: {} };
  const catalogo = exec.catalogFor(grant);
  c.ok('critério 6: catálogo filtra pela concessão (só srv.* read)', catalogo.length === 1 && catalogo[0].name === 'get_a' && catalogo[0].server === 'srv', JSON.stringify(catalogo.map((t) => `${t.server}.${t.name}`)));
  c.ok('critério 6: write-remote não entra no catálogo read-only', !catalogo.some((t) => t.name.includes('update')));
}

c.end();
