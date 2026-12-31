#!/usr/bin/env node
/**
 * check-mcp-runtime.mjs — U3 (PHASE-00) T-GAP-07: caracteriza o runtime MCP
 * (McpRegistry + McpManager + McpClient) com o FakeMcpServer (processo stdio REAL).
 *
 * Positivo: sobe, lista, chama; `killAll` encerra o pid (kill -0). Negativo:
 * servidor que sai na partida não derruba o `start`; registro sem servidores.
 * `@legacy`: sem timeout na chamada; `printEnv` mostra FAKE_SECRET; nome
 * desconhecido cai no 1º servidor; servidor sem autoApprove aprova `update_x`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeMcpServer, checker, pidAlive } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { McpRegistry } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpRegistry.js'));
const { McpManager } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpManager.js'));

const c = checker('check-mcp-runtime');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-mcp-'));
process.env.FAKE_SECRET = 'sk-fake-nao-real';

// ── sobe, lista, chama, killAll ──────────────────────────────────────────────
{
  const srv = createFakeMcpServer(dir, {
    name: 'fk',
    tools: [
      { name: 'ler', behavior: 'ok', text: 'conteudo' },
      { name: 'env', behavior: 'printEnv' },
      { name: 'update_x', behavior: 'ok', text: 'atualizado' },
    ],
  });
  const registry = McpRegistry.load({
    cwd: dir,
    localServers: { fk: { command: srv.config.command, args: srv.config.args } },
  });
  const mcp = new McpManager(registry);
  const tools = await mcp.start();
  c.ok('McpManager: sobe e lista ferramentas', tools.length === 3, `${tools.length} tools`);

  const cliente = [...mcp['clients'].values()][0];
  const pid = cliente?.pid;
  await mcp.killAll();
  const aindaVivo = pid ? pidAlive(pid) : false;
  c.ok('McpManager: killAll encerra o pid (kill -0 confirma)', pid ? !aindaVivo : false, `pid=${pid} vivo=${aindaVivo}`);
}

// ── servidor que sai na partida não derruba o start ──────────────────────────
{
  const morto = createFakeMcpServer(dir, { name: 'morto', tools: [], exitOnStart: true });
  const bom = createFakeMcpServer(dir, { name: 'bom', tools: [{ name: 'ok', behavior: 'ok' }] });
  const registry = McpRegistry.load({
    cwd: dir,
    localServers: {
      morto: { command: morto.config.command, args: morto.config.args },
      bom: { command: bom.config.command, args: bom.config.args },
    },
  });
  const mcp = new McpManager(registry);
  const tools = await mcp.start();
  // o "morto" falha e é descartado; o "bom" segue e expõe sua tool
  c.ok('McpManager: servidor que sai na partida não derruba os demais', tools.some((t) => t.name === 'ok'), `${tools.length} tools`);
  await mcp.killAll();
}

// ── registro sem servidores ──────────────────────────────────────────────────
{
  const registry = McpRegistry.load({ cwd: dir, localServers: {} });
  const mcp = new McpManager(registry);
  const tools = await mcp.start();
  c.ok('McpManager: sem servidores → lista vazia', tools.length === 0);
  await mcp.killAll();
}

// ── sem servidores, MAS com tool NATIVA: o catálogo não pode sumir ───────────
// Regressão real (31/12): sem MCP configurado, o early-return do `start()`
// descartava `repo_map`/`tools_search` → request com `tools: 0` → o modelo
// deepseek "inventava" a chamada em texto (DSML) e `toolCalls: 0`.
{
  const registry = McpRegistry.load({ cwd: dir, localServers: {} });
  const mcp = new McpManager(registry);
  mcp.registerNativeTool(
    { server: 'harness', name: 'repo_map', description: 'mapa', inputSchema: { type: 'object', properties: {} } },
    async () => 'mapa',
  );
  const tools = await mcp.start();
  c.ok('McpManager: sem servidores, tool NATIVA continua no catálogo', tools.length === 1 && tools[0].name === 'repo_map', `${tools.length} tools`);
  c.ok('McpManager: getTools() reflete a tool nativa', mcp.getTools().some((t) => t.name === 'repo_map'));
  await mcp.killAll();
}

// ── @legacy: sem autoApprove, update_x é aprovado (política permissiva) ──────
{
  const registry = McpRegistry.load({
    cwd: dir,
    localServers: { s1: { command: 'node', args: ['--version'] } }, // sem autoApprove
  });
  const decisao = registry.isToolApproved('s1', 'update_x');
  // PHASE-01A U3 (D5, AUD-008 invertido): sem autoApprove, update_x NÃO é aprovada.
  c.ok('MCP: servidor sem autoApprove NEGA update_x (negação por padrão)', decisao.approved === false, decisao.reason);
  // U3 (D5 3.4 item 3): heurística read (get_/list_/search_) aprova sem autoApprove.
  const read = registry.isToolApproved('s1', 'list_items');
  c.ok('MCP: heurística read (list_) aprova sem autoApprove', read.approved === true, read.reason);
}

// ── @legacy: nome desconhecido cai no 1º servidor ────────────────────────────
{
  const registry = McpRegistry.load({
    cwd: dir,
    localServers: {
      s1: { command: 'node', args: ['--version'] },
      s2: { command: 'node', args: ['--version'] },
    },
  });
  const resolvido = registry.resolveServerForTool('ferramenta_desconhecida');
  // PHASE-01A U3 (D5, AUD-008 invertido): NÃO cai no 1º servidor (→ undefined).
  c.ok('MCP: nome desconhecido NÃO cai no 1º servidor (undefined)', resolvido === undefined, `resolvido=${resolvido}`);
}

delete process.env.FAKE_SECRET;
rmSync(dir, { recursive: true, force: true });
c.end();
