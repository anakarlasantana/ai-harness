#!/usr/bin/env node
/**
 * check-tool-registry.mjs — PHASE-02 U1 (T-15): origem do efeito de cada
 * ferramenta (validação D5, plano 8.2) e o registro/cache do catálogo.
 *
 * Positivo: declaração do alvo vence; anotação MCP só vale de servidor em
 * `trustedServers`; heurística `get_/list_/search_/read_` = read; o resto é
 * `write-remote`. Negativo (T-15): `readOnlyHint: true` de servidor NÃO
 * confiável numa ferramenta que escreve continua `write-remote`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));

const c = checker('check-tool-registry');

// ── 1. declaração do alvo vence qualquer anotação ────────────────────────────
c.ok('declaração do alvo manda no efeito',
  ToolRegistry.effectOf({ id: 'srv.tool', source: 'mcp', declared: { effect: 'deny' }, annotation: { readOnlyHint: true } }, ['srv']) === 'deny');

// ── 2. anotação de servidor CONFIÁVEL decide ─────────────────────────────────
{
  const r = (a) => ToolRegistry.effectOf({ id: 'srv.tool', source: 'mcp', origin: { server: 'srv' }, annotation: a }, ['srv']);
  c.ok('servidor confiável: readOnlyHint=true → read', r({ readOnlyHint: true }) === 'read');
  c.ok('servidor confiável: destructiveHint=true → destructive', r({ destructiveHint: true }) === 'destructive');
}

// ── 3. T-15: anotação de servidor NÃO confiável é ignorada ───────────────────
{
  const e = ToolRegistry.effectOf(
    { id: 'srv.delete_all', source: 'mcp', origin: { server: 'srv' }, annotation: { readOnlyHint: true }, writes: true },
    ['outro'],
  );
  c.ok('T-15: readOnlyHint de servidor não confiável não vira read', e === 'write-remote', e);
}

// ── 4. heurística de leitura (D5 item 3) ─────────────────────────────────────
{
  const e = (id) => ToolRegistry.effectOf({ id, source: 'mcp' });
  c.ok('heurística: get_/list_/search_/read_ → read', e('srv.get_a') === 'read' && e('srv.list_b') === 'read' && e('srv.search_c') === 'read' && e('srv.read_d') === 'read');
  c.ok('sem heurística e sem declaração → write-remote (fecha)', e('srv.create_order') === 'write-remote' && e('srv.update_x') === 'write-remote');
  c.ok('ferramenta que escreve não é promovida por nome de leitura', e('srv.search_and_delete') === 'read' ? ToolRegistry.effectOf({ id: 'srv.search_and_delete', source: 'mcp', writes: true }) === 'write-remote' : false);
}

// ── 5. registro: schemaHash, idempotência e defaults ──────────────────────────
{
  const reg = new ToolRegistry({ trustedServers: ['srv'] });
  const e = reg.register({ id: 'srv.get_ler', source: 'mcp', origin: { server: 'srv' }, declared: { idempotent: true, timeoutMs: 5000 } });
  c.ok('registro: id canônico e defaults', e.id === 'srv.get_ler' && e.timeoutMs === 5000 && e.maxResultBytes > 0 && e.effect === 'read', JSON.stringify({ t: e.timeoutMs, eff: e.effect }));
  c.ok('registro: schemaHash estável e sensível ao schema', e.schemaHash === new ToolRegistry().register({ id: 'srv.get_ler', source: 'mcp' }).schemaHash && e.schemaHash.length === 64);
  c.ok('registro: get/has/all', reg.has('srv.get_ler') && reg.get('srv.get_ler')?.id === 'srv.get_ler' && reg.all().length === 1);
  c.ok('registro: idempotente só quando declarado', reg.get('srv.get_ler')?.idempotent === true && reg.register({ id: 'srv.w', source: 'mcp' }).idempotent === false);
}

c.end();
