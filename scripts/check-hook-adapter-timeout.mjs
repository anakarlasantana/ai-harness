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

// ── U6 (invertido): leitura falha (status null) sai 0; escrita falha sai 2 ──
{
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  const hookPath = path.join(dir, HARNESS_HOOK);
  writeFileSync(hookPath, renderHookScript(), 'utf8');
  const AI = path.join(dir, 'nao-existe-ai');

  // leitura (payload sem comando de escrita) + CLI falha -> ainda sai 0
  const rLeitura = spawnSync(process.execPath, [hookPath, 'tool_call', 'kiro'], {
    cwd: dir, encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'read_file', tool_input: { path: 'a.ts' } }),
    env: { ...process.env, AI_BIN: AI },
  });
  c.ok('hook-adapter (U6): leitura + CLI falha -> exit 0', rLeitura.status === 0, `status=${rLeitura.status}`);

  // escrita (comando de escrita no payload) + CLI falha -> exit 2 (fail-closed)
  const rEscrita = spawnSync(process.execPath, [hookPath, 'tool_call', 'kiro'], {
    cwd: dir, encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'shell', tool_input: { command: 'rm -rf /tmp/x' } }),
    env: { ...process.env, AI_BIN: AI },
  });
  c.ok('hook-adapter (U6): escrita + CLI falha -> exit 2 (fail-closed)', rEscrita.status === 2, `status=${rEscrita.status}`);
}

// ── U6 (invertido): o adaptador TEM tratamento de timeout/falha ─────────────
{
  const codigo = renderHookScript();
  const trataTimeout = /r\.error/.test(codigo) && /status\s*===?\s*null/.test(codigo);
  c.ok('hook-adapter (U6): trata timeout/falha (r.error + status null)', trataTimeout);
}

rmSync(dir, { recursive: true, force: true });
c.end();
