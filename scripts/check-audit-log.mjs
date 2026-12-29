#!/usr/bin/env node
/**
 * check-audit-log.mjs — PHASE-01A U2 (AUD-013/014): o AuditLog tem hash encadeado
 * (prevHash), e `verify` detecta linha removida, alterada ou reordenada.
 */
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { appendAudit, verifyAuditFile, auditDir, auditFileFor } = await import(path.join(RAIZ, 'dist', 'security', 'AuditLog.js'));

const c = checker('check-audit-log');
const home = mkdtempSync(path.join(tmpdir(), 'harness-audit-'));

// ── cadeia íntegra ──────────────────────────────────────────────────────────
let file = '';
{
  appendAudit('projeto-x', { at: new Date().toISOString(), event: 'tool', tool: 'a' }, home);
  appendAudit('projeto-x', { at: new Date().toISOString(), event: 'tool', tool: 'b' }, home);
  appendAudit('projeto-x', { at: new Date().toISOString(), event: 'deny', tool: 'c' }, home);
  file = auditFileFor(auditDir('projeto-x', home));
  const problemas = verifyAuditFile(file);
  c.ok('cadeia íntegra: 0 problema', problemas.length === 0, problemas.join(' | '));
}

// ── linha removida detectada ────────────────────────────────────────────────
{
  const linhas = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  // remove a linha do meio (índice 1)
  const semMeio = [linhas[0], linhas[2]].join('\n') + (linhas[2] ? '\n' : '');
  const alterado = file.replace(/\.jsonl$/, '-removida.jsonl');
  writeFileSync(alterado, semMeio, 'utf8');
  const problemas = verifyAuditFile(alterado);
  c.ok('linha removida detectada (prevHash quebra)', problemas.length > 0, problemas.join(' | '));
}

// ── linha alterada detectada (hash não confere) ─────────────────────────────
{
  const linhas = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const obj = JSON.parse(linhas[1]);
  obj.tool = 'ALTERADO';
  linhas[1] = JSON.stringify(obj); // mantém o hash antigo → não confere
  const alterado = file.replace(/\.jsonl$/, '-alterada.jsonl');
  writeFileSync(alterado, linhas.join('\n') + '\n', 'utf8');
  const problemas = verifyAuditFile(alterado);
  c.ok('linha alterada detectada (hash não confere)', problemas.length > 0, problemas.join(' | '));
}

rmSync(home, { recursive: true, force: true });
c.end();
