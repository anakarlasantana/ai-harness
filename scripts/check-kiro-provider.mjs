#!/usr/bin/env node
/**
 * check-kiro-provider.mjs — U4 (PHASE-00) T-GAP-06: caracteriza o KiroProvider.
 *
 * Positivo: texto e pseudo-JSON (tool call) via FakeKiroCli; cleanKiroOutput
 * remove o rodapé. Negativo: saída vazia + código ≠ 0 lança.
 * `@legacy`: spawnSync bloqueia o event loop (timer paralelo não dispara).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeKiroCli, checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { KiroProvider, cleanKiroOutput } = await import(path.join(RAIZ, 'dist', 'providers', 'KiroProvider.js'));

const c = checker('check-kiro-provider');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-kiro-'));

function envCom(bin) {
  // PHASE-01A U8 (H12): KIRO_CLI_BIN só é aceito se em security.trustedBinaries.kiro.
  // Cria um cwd com o contrato declarando o bin como confiável.
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-kiro-ctx-'));
  mkdirSync(path.join(cwd, '.harness'), { recursive: true });
  writeFileSync(path.join(cwd, '.harness', 'context.json'), JSON.stringify({ security: { trustedBinaries: { kiro: [bin] } } }));
  return { KIRO_CLI_BIN: bin, cwd };
}

// ── texto ────────────────────────────────────────────────────────────────────
{
  const k = createFakeKiroCli(path.join(dir, 't1'), { mode: 'text', text: 'olá do kiro' });
  const p = new KiroProvider(envCom(k.bin));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  c.ok('kiro: texto via FakeKiroCli', r.type === 'text' && r.text.includes('olá do kiro'), r.text);
}

// ── pseudo-JSON vira tool call ───────────────────────────────────────────────
{
  const k = createFakeKiroCli(path.join(dir, 't2'), { mode: 'tool', tool: { name: 'srv.ler', arguments: { a: 1 } } });
  const p = new KiroProvider(envCom(k.bin));
  const r = await p.completion([{ role: 'user', content: 'oi' }], { tools: [{ server: 'srv', name: 'ler', inputSchema: {} }] });
  c.ok('kiro: pseudo-JSON vira tool call', r.type === 'tool_calls' && r.toolCalls[0].name === 'srv.ler', JSON.stringify(r.toolCalls?.[0]));
}

// ── empty-fail lança ────────────────────────────────────────────────────────
{
  const k = createFakeKiroCli(path.join(dir, 't3'), { mode: 'empty-fail' });
  const p = new KiroProvider(envCom(k.bin));
  let erro = false;
  try {
    await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  } catch (e) { erro = true; }
  c.ok('kiro: saída vazia + código ≠ 0 lança', erro === true);
}

// ── cleanKiroOutput remove rodapé e ANSI ─────────────────────────────────────
{
  const cru = '\u001b[31mresposta\u001b[0m\n\n▸ Credits: 0.10 • Time: 1s\n';
  const limpo = cleanKiroOutput(cru);
  c.ok('cleanKiroOutput: remove ANSI e rodapé de créditos', limpo === 'resposta', JSON.stringify(limpo));
}

// ── @legacy: spawnSync bloqueia o event loop ────────────────────────────────
{
  const k = createFakeKiroCli(path.join(dir, 't4'), { mode: 'sleep', sleepSec: 1, text: 'dormiu' });
  const p = new KiroProvider(envCom(k.bin));
  let timerDisparou = false;
  const t0 = Date.now();
  const timer = setTimeout(() => { timerDisparou = true; }, 100);
  await p.completion([{ role: 'user', content: 'oi' }], { tools: [] });
  clearTimeout(timer);
  const durou = Date.now() - t0;
  // se spawnSync bloqueou, o timer de 100ms NÃO disparou antes da resposta voltar
  c.legacy('AUD-019', 'kiro: spawnSync bloqueia o event loop (timer paralelo não dispara)', timerDisparou === false && durou >= 900, `timerDisparou=${timerDisparou} durou=${durou}ms`);
}

// ── U8 (H12): KIRO_CLI_BIN fora de trustedBinaries é RECUSADO ────────────────
{
  const cwd = mkdtempSync(path.join(tmpdir(), 'harness-kiro-u8-'));
  mkdirSync(path.join(cwd, '.harness'), { recursive: true });
  writeFileSync(path.join(cwd, '.harness', 'context.json'), JSON.stringify({ security: { trustedBinaries: { kiro: ['/outro/permitido'] } } }));
  let recusou = false;
  try {
    new KiroProvider({ KIRO_CLI_BIN: '/bin/kiro-cli-nao-confiado', cwd });
  } catch {
    recusou = true;
  }
  c.ok('U8: KIRO_CLI_BIN fora de trustedBinaries é recusado', recusou);
  rmSync(cwd, { recursive: true, force: true });
}

rmSync(dir, { recursive: true, force: true });
c.end();
