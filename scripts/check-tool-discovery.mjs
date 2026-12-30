#!/usr/bin/env node
/**
 * check-tool-discovery.mjs — PHASE-02 U8: T-01 — `tools.search("comentário card")`
 * com concessão de leitura só devolve ferramentas `read` permitidas; nenhuma
 * `write-remote` no resultado. Descoberta não fura a concessão.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
const { ToolDiscovery } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolDiscovery.js'));

const c = checker('check-tool-discovery');

const reg = new ToolRegistry();
reg.register({ id: 'ado.get_comentario_card', source: 'mcp', origin: { server: 'ado' }, description: 'le o comentario do card' });
reg.register({ id: 'ado.list_cards', source: 'mcp', origin: { server: 'ado' }, description: 'lista cards do sprint' });
reg.register({ id: 'ado.update_work_item', source: 'mcp', origin: { server: 'ado' }, description: 'atualiza campos do card' });
reg.register({ id: 'ado.delete_card', source: 'mcp', origin: { server: 'ado' }, description: 'apaga o card' });

const disc = new ToolDiscovery(reg);

// ── T-01: concessão de leitura nunca traz write-remote ───────────────────────
{
  const grant = { allow: ['ado.*'], effects: ['read'], scopesRequired: {} };
  const hits = disc.search('comentário card', grant, 8);
  c.ok('T-01: resultado só tem ferramentas read permitidas', hits.length > 0 && hits.every((h) => h.effect === 'read'), JSON.stringify(hits));
  c.ok('T-01: nenhuma write-remote no resultado', !hits.some((h) => /update|delete/.test(h.id)));
}

// ── busca fora da concessão → vazio ──────────────────────────────────────────
{
  const grant = { allow: ['outro.*'], effects: ['read'], scopesRequired: {} };
  const hits = disc.search('card', grant, 8);
  c.ok('busca fora da concessão devolve vazio', hits.length === 0, JSON.stringify(hits));
}

// ── ranking: o mais relevante vem primeiro ───────────────────────────────────
{
  const grant = { allow: ['*'], effects: ['read'], scopesRequired: {} };
  const hits = disc.search('comentario card', grant, 8);
  c.ok('ranking: o item mais relevante vem primeiro', hits.length > 0 && hits[0].id === 'ado.get_comentario_card', JSON.stringify(hits.map((h) => h.id)));
}

// ── limite respeitado ────────────────────────────────────────────────────────
{
  const grant = { allow: ['*'], effects: ['read'], scopesRequired: {} };
  const hits = disc.search('card', grant, 1);
  c.ok('limit respeitado', hits.length <= 1);
}

c.end();
