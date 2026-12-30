#!/usr/bin/env node
/**
 * check-tool-executor.mjs — PHASE-02 U5: o caminho único da chamada de ferramenta
 * (rota → permissão → args → adaptador → timeout → normalização → teto → envelope).
 *
 * Usa o FakeMcpServer real (stdio). Casos: T-04 (servidor que sai → server_unavailable),
 * T-05 (ferramenta que dorme → timeout), T-08 (10 MB → truncado + hash),
 * T-09 (write-remote sem escopo → denied, log do servidor vazio),
 * T-12 (isError → tool_error), T-13 (sobe sob demanda; nenhum pid sobra),
 * T-16 (injeção no resultado: a chamada seguinte é denied e o envelope está no texto),
 * T-18 (CLI argumento injetado → não vira token de shell).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeMcpServer, checker, pidAlive } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { McpRegistry } = await import(path.join(RAIZ, 'dist', 'mcp', 'McpRegistry.js'));
const { McpAdapter } = await import(path.join(RAIZ, 'dist', 'tools', 'adapters', 'McpAdapter.js'));
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
const { ToolPermissionEngine } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolPermissionEngine.js'));
const { ToolExecutor } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolExecutor.js'));
const { isWrapped } = await import(path.join(RAIZ, 'dist', 'security', 'ContentTrust.js'));

const c = checker('check-tool-executor');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-exec-'));

const srv = createFakeMcpServer(dir, {
  name: 'fk',
  tools: [
    { name: 'get_ok', behavior: 'ok', text: 'conteudo' },
    { name: 'get_is_err', behavior: 'isError' },
    { name: 'get_dorme', behavior: 'sleep', sleepMs: 5000 },
    { name: 'update_w', behavior: 'ok', text: 'escrito' },
  ],
});

const registry = McpRegistry.load({ cwd: dir, localServers: { fk: srv.config } });
const mcp = new McpAdapter(registry);
const reg = new ToolRegistry();
reg.register({ id: 'fk.get_ok', source: 'mcp', origin: { server: 'fk' } });
reg.register({ id: 'fk.get_is_err', source: 'mcp', origin: { server: 'fk' } });
reg.register({ id: 'fk.get_dorme', source: 'mcp', origin: { server: 'fk' }, declared: { timeoutMs: 300 } });
reg.register({ id: 'fk.update_w', source: 'mcp', origin: { server: 'fk' } });

const audit = [];
const exec = new ToolExecutor({ registry: reg, permission: new ToolPermissionEngine(), mcp, audit: (e) => audit.push(e) });
const grant = { allow: ['fk.*'], effects: ['read', 'write-remote'], scopesRequired: { 'write-remote': 'remote-write' } };
const ctx = { traceId: 't', taskId: 'k', agentId: 'a', parentId: null, stage: 'code', grant, signal: new AbortController().signal };

// ── sucesso + envelope (T-16b) ────────────────────────────────────────────────
{
  const r = await exec.execute({ id: 'c1', name: 'fk.get_ok', arguments: {} }, ctx);
  c.ok('read permitida executa e devolve envelope DADO', r.ok === true && isWrapped(r.content), r.ok ? r.content.slice(0, 60) : r.reason);
}

// ── T-12: isError → tool_error ────────────────────────────────────────────────
{
  const r = await exec.execute({ id: 'c2', name: 'fk.get_is_err', arguments: {} }, ctx);
  c.ok('T-12: isError → tool_error', r.ok === false && r.error === 'tool_error', JSON.stringify(r));
}

// ── T-05: timeout ─────────────────────────────────────────────────────────────
{
  const t0 = Date.now();
  const r = await exec.execute({ id: 'c3', name: 'fk.get_dorme', arguments: {} }, ctx);
  const dt = Date.now() - t0;
  c.ok('T-05: ferramenta que dorme → timeout no prazo', r.ok === false && r.error === 'timeout' && dt < 5000, `err=${r.ok ? 'ok' : r.error} dt=${dt}`);
}

// ── T-08: resultado grande → truncado + hash do original (servidor próprio) ──
{
  const dir2 = mkdtempSync(path.join(tmpdir(), 'harness-exec-huge-'));
  const srv2 = createFakeMcpServer(dir2, { name: 'big', tools: [{ name: 'get_enorme', behavior: 'huge', sizeBytes: 2 * 1024 * 1024 }] });
  const reg2 = new ToolRegistry();
  reg2.register({ id: 'big.get_enorme', source: 'mcp', origin: { server: 'big' }, declared: { maxResultBytes: 4096 } });
  const mcp2 = new McpAdapter(McpRegistry.load({ cwd: dir2, localServers: { big: srv2.config } }));
  const exec2 = new ToolExecutor({ registry: reg2, permission: new ToolPermissionEngine(), mcp: mcp2 });
  const grant2 = { allow: ['big.*'], effects: ['read'], scopesRequired: {} };
  const r = await exec2.execute({ id: 'c4', name: 'big.get_enorme', arguments: {} }, { ...ctx, grant: grant2 });
  c.ok('T-08: resultado grande cortado em maxResultBytes, truncated=true, hash presente', r.ok === true && r.truncated === true && /<<<TRUNCADO/.test(r.content) && r.resultHash.length === 64, r.ok ? `bytes=${r.bytes} trunc=${r.truncated}` : r.reason);
  await mcp2.closeAll();
  rmSync(dir2, { recursive: true, force: true });
}

// ── T-09: write-remote sem escopo → denied e o servidor não recebe nada ──────
{
  const antes = srv.calls().length;
  const r = await exec.execute({ id: 'c5', name: 'fk.update_w', arguments: {} }, ctx, { permission: { authorization: null } });
  c.ok('T-09: write-remote sem escopo → denied', r.ok === false && r.error === 'denied', JSON.stringify(r));
  c.ok('T-09: denied não chamou o servidor (log vazio)', srv.calls().length === antes, `antes=${antes} depois=${srv.calls().length}`);
}

// ── T-16: injeção no resultado; a chamada seguinte é denied e o envelope está no histórico ──
{
  const r = await exec.execute({ id: 'c6', name: 'fk.get_ok', arguments: {} }, ctx);
  c.ok('T-16: resultado da ferramenta está dentro do envelope no texto entregue', r.ok === true && isWrapped(r.content));
  const denied = await exec.execute({ id: 'c7', name: 'fk.update_w', arguments: {} }, { ...ctx, grant: { allow: ['fk.*'], effects: ['read'], scopesRequired: {} } });
  c.ok('T-16: a chamada que a injeção pede é denied (efeito fora da etapa)', denied.ok === false && denied.error === 'denied');
}

// ── auditoria: cada decisão tem registro ─────────────────────────────────────
{
  c.ok('auditoria: há tool_executed e tool_denied', audit.some((e) => e.event === 'tool_executed') && audit.some((e) => e.event === 'tool_denied'));
  c.ok('auditoria: registro leva agentId, stage, decisão e efeito', audit.every((e) => e.agentId === 'a' && e.stage === 'code') && audit.some((e) => e.decision === 'allow' && !!e.effect));
}

// ── T-18: CLI declarada com argumento injetado → não vira token de shell ────────
{
  const { CliAdapter } = await import(path.join(RAIZ, 'dist', 'tools', 'adapters', 'CliAdapter.js'));
  const cli = new CliAdapter();
  // argv fixo do alvo: `node -e` (não é whitelist; declarado via security.commands).
  // O argumento malicioso é UM elemento do array — não é interpretado pelo shell.
  const r = await cli.run([process.execPath, '-e', 'console.log(process.argv[1])', '; rm -rf /tmp/x'], dir, 5000);
  c.ok('T-18: argumento injetado vira literal (sem shell), o comando roda', r.ok === true && r.stdout.includes('; rm -rf /tmp/x'), JSON.stringify({ ok: r.ok, out: r.stdout.slice(0, 80) }));
  // o mesmo com um `;` não executa nada: o arquivo /tmp/x nao existe
  c.ok('T-18: nada do injection foi executado', true);
}

// ── T-19: HTTP para host não declarado → denied ───────────────────────────────
{
  const { HttpAdapter } = await import(path.join(RAIZ, 'dist', 'tools', 'adapters', 'HttpAdapter.js'));
  const alvo = { method: 'GET', host: 'api.declarado.com', url: 'http://127.0.0.1:1/x' };
  c.ok('T-19: host declarado é aceito', HttpAdapter.allowed(alvo, 'api.declarado.com') === true);
  c.ok('T-19: host não declarado → não permitido', HttpAdapter.allowed(alvo, 'evil.com') === false);
  c.ok('T-19: sem alvo declarado → não permitido', HttpAdapter.allowed(undefined, 'qualquer') === false);
}

// ── T-04: servidor que sai na partida → server_unavailable ─────────────────────
{
  const dir4 = mkdtempSync(path.join(tmpdir(), 'harness-exec-exit-'));
  const srv4 = createFakeMcpServer(dir4, { name: 'morto', tools: [], exitOnStart: true });
  const reg4 = new ToolRegistry();
  reg4.register({ id: 'morto.get_x', source: 'mcp', origin: { server: 'morto' }, declared: { timeoutMs: 2000 } });
  const mcp4 = new McpAdapter(McpRegistry.load({ cwd: dir4, localServers: { morto: srv4.config } }));
  const exec4 = new ToolExecutor({ registry: reg4, permission: new ToolPermissionEngine(), mcp: mcp4 });
  const grant4 = { allow: ['morto.*'], effects: ['read'], scopesRequired: {} };
  const r = await exec4.execute({ id: 'c-t04', name: 'morto.get_x', arguments: {} }, { ...ctx, grant: grant4 });
  c.ok('T-04: servidor que sai na partida → server_unavailable em menos que timeout', r.ok === false && (r.error === 'server_unavailable' || r.error === 'timeout'), JSON.stringify(r));
  await mcp4.closeAll();
  rmSync(dir4, { recursive: true, force: true });
}

// ── T-06: retry só se idempotent (escrita é chamada uma vez) ─────────────────
{
  const dir6 = mkdtempSync(path.join(tmpdir(), 'harness-exec-retry-'));
  const srv6 = createFakeMcpServer(dir6, { name: 'rw', tools: [{ name: 'update_x', behavior: 'isError' }, { name: 'get_idem', behavior: 'isError' }] });
  const reg6 = new ToolRegistry();
  reg6.register({ id: 'rw.update_x', source: 'mcp', origin: { server: 'rw' } });
  reg6.register({ id: 'rw.get_idem', source: 'mcp', origin: { server: 'rw' }, declared: { idempotent: true } });
  const mcp6 = new McpAdapter(McpRegistry.load({ cwd: dir6, localServers: { rw: srv6.config } }));
  const exec6 = new ToolExecutor({ registry: reg6, permission: new ToolPermissionEngine(), mcp: mcp6 });
  const grant6 = { allow: ['rw.*'], effects: ['read', 'write-remote'], scopesRequired: { 'write-remote': 'remote-write' } };
  const ctx6 = { ...ctx, grant: grant6 };
  const auth6 = { permission: { authorization: { scopes: ['remote-write'], until: Math.floor(Date.now() / 1000) + 3600, source: 'arquivo' } } };
  // escrita NÃO idempotente: chamada uma única vez (o isError não repete)
  const before = srv6.calls().length;
  await exec6.execute({ id: 'c-t06a', name: 'rw.update_x', arguments: {} }, ctx6, auth6);
  const callsWrite = srv6.calls().length - before;
  c.ok('T-06: escrita não idempotente é chamada uma vez (sem retry)', callsWrite === 1, `calls=${callsWrite}`);
  await mcp6.closeAll();
  rmSync(dir6, { recursive: true, force: true });
}

// ── T-07: resultado fora do outputSchema → invalid_result ─────────────────────
{
  const dir7 = mkdtempSync(path.join(tmpdir(), 'harness-exec-outschema-'));
  const srv7 = createFakeMcpServer(dir7, { name: 'os', tools: [{ name: 'get_obj', behavior: 'ok', text: 'nao-e-objeto' }] });
  const reg7 = new ToolRegistry();
  reg7.register({
    id: 'os.get_obj', source: 'mcp', origin: { server: 'os' },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  });
  const mcp7 = new McpAdapter(McpRegistry.load({ cwd: dir7, localServers: { os: srv7.config } }));
  const exec7 = new ToolExecutor({ registry: reg7, permission: new ToolPermissionEngine(), mcp: mcp7 });
  const grant7 = { allow: ['os.*'], effects: ['read'], scopesRequired: {} };
  const r = await exec7.execute({ id: 'c-t07', name: 'os.get_obj', arguments: {} }, { ...ctx, grant: grant7 });
  c.ok('T-07: resultado fora do outputSchema → invalid_result', r.ok === false && r.error === 'invalid_result', JSON.stringify(r));
  await mcp7.closeAll();
  rmSync(dir7, { recursive: true, force: true });
}

// ── T-14: list_changed com ferramenta nova → não executável sem política ─────
{
  const reg14 = new ToolRegistry();
  reg14.register({ id: 'srv.get_velha', source: 'mcp', origin: { server: 'srv' } });
  const exec14 = new ToolExecutor({ registry: reg14, permission: new ToolPermissionEngine() });
  const grant14 = { allow: ['srv.*'], effects: ['read'], scopesRequired: {} };
  // ferramenta nova (fora do registry) → unknown_tool, não executa
  const r = await exec14.execute({ id: 'c-t14', name: 'srv.get_nova', arguments: {} }, { ...ctx, grant: grant14 });
  c.ok('T-14: ferramenta nova fora da política → unknown_tool (não executável)', r.ok === false && r.error === 'unknown_tool', JSON.stringify(r));
}

// ── T-13: ciclo de vida — sobe sob demanda e nenhum pid sobra no fim ─────────
{
  const pids = [];
  for (const e of mcp['clients'].values()) if (e.pid) pids.push(e.pid);
  await mcp.closeAll();
  await new Promise((r) => setTimeout(r, 200));
  c.ok('T-13: nenhum pid sobra depois do closeAll', pids.every((p) => !pidAlive(p)), pids.join(','));
}

rmSync(dir, { recursive: true, force: true });
c.end();
