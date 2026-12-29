#!/usr/bin/env node
/**
 * check-hook-adapter-timeout.mjs — U8 (PHASE-00) T-GAP-17: caracteriza o
 * adaptador de hook (`.harness/hook.mjs`). `@legacy`: quando o CLI falha ao
 * spawnar OU estoura o timeout de 15 s (`r.status === null`), o adaptador sai 0
 * (sucesso) em vez de sinalizar — o erro/timeout é mascarado.
 */
import { writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { renderHookScript, HARNESS_HOOK } = await import(path.join(RAIZ, 'dist', 'context', 'HookSync.js'));

const c = checker('check-hook-adapter-timeout');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-adapter-'));

// ── o adaptador gerado usa spawnSync com timeout 15000 ──────────────────────
{
  const codigo = renderHookScript();
  c.ok('adaptador: gera .harness/hook.mjs com spawnSync timeout 15000', /timeout:\s*15000/.test(codigo));
  c.ok('adaptador: repassa stdin para `ai ops hook`', codigo.includes('"ops", "hook"') && codigo.includes('AI_BIN'));
}

// ── @legacy: CLI falha (status null) → adaptador sai 0 ─────────────────────
{
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  const hookPath = path.join(dir, HARNESS_HOOK);
  writeFileSync(hookPath, renderHookScript(), 'utf8');

  // `AI_BIN` inexistente: o spawnSync interno retorna status null (ENOENT).
  // O adaptador não distingue isso de sucesso e sai 0.
  const r = spawnSync(process.execPath, [hookPath, 'tool_call', 'kiro'], {
    cwd: dir,
    encoding: 'utf8',
    input: '',
    env: { ...process.env, AI_BIN: path.join(dir, 'nao-existe-ai') },
  });
  c.legacy('AUD-017', 'hook-adapter: CLI que falha ao spawnar (status null) ainda sai 0', r.status === 0, `status=${r.status}`);
}

// ── @legacy: o adaptador não tem tratamento de timeout (estrutural) ─────────
{
  const codigo = renderHookScript();
  // Não há branch para `r.error` (ETIMEDOUT) nem para `r.status === null`.
  const trataTimeout = /r\.signal|ETIMEDOUT|r\.error|status\s*===?\s*null/i.test(codigo);
  c.legacy('AUD-017', 'hook-adapter: sem tratamento explícito de timeout (sai 0 mascarando o estouro do 15s)', trataTimeout === false);
}

rmSync(dir, { recursive: true, force: true });
c.end();
