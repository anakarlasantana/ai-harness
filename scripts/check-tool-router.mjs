#!/usr/bin/env node
/**
 * check-tool-router.mjs — PHASE-02 U2: resolução do nome da chamada para o
 * `ToolEntry`. T-02 (nome ambíguo → unknown_tool com candidatos) e T-03
 * (ferramenta inexistente → unknown_tool). O roteador nunca cai no 1º servidor.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
const { ToolRouter } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRouter.js'));

const c = checker('check-tool-router');

// catálogo com duas ferramentas de nomes iguais em servidores diferentes
const reg = new ToolRegistry();
reg.register({ id: 'a.list', source: 'mcp', origin: { server: 'a' } });
reg.register({ id: 'b.list', source: 'mcp', origin: { server: 'b' } });
reg.register({ id: 'harness.repo_map', source: 'native' });
const router = new ToolRouter(reg);

// ── resolução exata ───────────────────────────────────────────────────────────
{
  const r = router.resolve('a.list');
  c.ok('id canônico resolve', r.ok && r.entry.id === 'a.list');
  const r2 = router.resolve('a__list');
  c.ok('forma srv__tool resolve para o mesmo id', r2.ok && r2.entry.id === 'a.list');
  const r3 = router.resolve('harness.repo_map');
  c.ok('ferramenta nativa resolve', r3.ok && r3.entry.id === 'harness.repo_map');
}

// ── T-03: ferramenta inexistente ─────────────────────────────────────────────
{
  const r = router.resolve('srv.nao_existe');
  c.ok('T-03: inexistente → unknown_tool, sem candidatos', !r.ok && r.error === 'unknown_tool' && r.candidates.length === 0, JSON.stringify(r));
}

// ── T-02: nome ambíguo → unknown_tool com a lista de candidatos ─────────────
{
  const r = router.resolve('list');
  c.ok('T-02: ambíguo → unknown_tool com candidatos', !r.ok && r.error === 'unknown_tool' && r.candidates.includes('a.list') && r.candidates.includes('b.list'), JSON.stringify(r));
}

// ── nome sem servidor mas único ───────────────────────────────────────────────
{
  const r = router.resolve('repo_map');
  c.ok('nome único sem servidor resolve', r.ok && r.entry.id === 'harness.repo_map');
}

// ── AUD-008: nunca cai no 1º servidor ────────────────────────────────────────
{
  const r = router.resolve('outro.qualquer');
  c.ok('nome de servidor desconhecido não cai no 1º servidor', !r.ok && r.error === 'unknown_tool');
}

c.end();
