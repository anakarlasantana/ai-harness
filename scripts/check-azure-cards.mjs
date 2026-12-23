#!/usr/bin/env node
/**
 * check-azure-cards.mjs — o harness publica no card de forma idempotente e só
 * com autorização (missão §10). Usa um MCP falso (stub) — nenhuma chamada real.
 *
 * Prova:
 *  1. sem autorização => não chama nada, needsAuthorization=true;
 *  2. autorizado => chama update_work_item, add_work_item_comment e anexos;
 *  3. idempotência: mesmo hash => skipped (não chama de novo);
 *  4. hash novo (rodada nova) => publica de novo;
 *  5. falha de tool é reportada em problems (não finge sucesso).
 */
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = await import(path.join(RAIZ, 'dist', 'audit', 'AzureCards.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-azcards-'));
const auditDir = path.join(ws, 'auditoria');
mkdirSync(auditDir, { recursive: true });

const calls = [];
const stub = async (server, tool, args) => {
  calls.push({ server, tool, args });
  if (tool === 'update_work_item' && args.workItemId === -1) throw new Error('boom');
  return { ok: true };
};

const baseInput = {
  workItemId: '70154',
  comment: 'Auditoria APROVADA: 16/16 cenários',
  fields: { 'Custom.PreRequisitos': '<ul></ul>', 'Custom.2f4ff029-8d8a-46f6-bced-3f977f43fae2': '<a href="https://dev.azure.com/o/p/_git/r/pullrequest/1">#1</a>' },
  attachments: [{ path: '/tmp/laudo.md', name: 'laudo.md' }],
  contentHash: A.contentHash('laudo v1', 1),
  authorized: true,
};

// 1. sem autorização => não chama
let r = await A.publishToCard(auditDir, stub, { ...baseInput, authorized: false });
ok('sem autorização não publica', r.needsAuthorization === true && calls.length === 0, JSON.stringify(calls));

// 2. autorizado => chama tudo
r = await A.publishToCard(auditDir, stub, baseInput);
ok('publica campos', calls.some((c) => c.tool === 'update_work_item'));
ok('publica comentário', calls.some((c) => c.tool === 'add_work_item_comment'));
ok('publica anexo', calls.some((c) => c.tool === 'create_work_item_attachment'));
ok('marca published', r.published === true && r.ok === true, JSON.stringify(r));
ok('gravou published.json', existsSync(path.join(auditDir, 'published.json')));

// 3. idempotência: mesmo hash => skipped
const antes = calls.length;
r = await A.publishToCard(auditDir, stub, baseInput);
ok('mesmo hash => skipped (não repete)', r.skipped === true && calls.length === antes, `calls=${calls.length - antes}`);

// 4. hash novo => publica de novo
r = await A.publishToCard(auditDir, stub, { ...baseInput, contentHash: A.contentHash('laudo v2', 2) });
ok('hash novo publica de novo', r.published === true && calls.length > antes);

// 5. falha de tool é reportada
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-azcards2-'));
const r2 = await A.publishToCard(path.join(ws2, 'a'), stub, {
  ...baseInput,
  workItemId: '-1',
  contentHash: 'hash-falha',
});
ok('falha de tool vai para problems', r2.problems.some((p) => /update_work_item falhou/.test(p)), JSON.stringify(r2.problems));

// 6. MCP que devolve `isError` NAO conta como publicado (achado no fixture 88888)
const ws3 = mkdtempSync(path.join(tmpdir(), 'harness-azcards3-'));
const erroStub = async () => ({ isError: true, content: [{ text: "Not Found: Work item '88888' not found" }] });
const r3 = await A.publishToCard(path.join(ws3, 'a'), erroStub, {
  ...baseInput,
  workItemId: '88888',
  contentHash: 'hash-erro',
  attachments: [],
});
ok('isError do MCP vai para problems', r3.problems.some((p) => /Not Found/.test(p)), JSON.stringify(r3.problems));
ok('isError do MCP NAO marca published', r3.published === false, JSON.stringify(r3));
ok('mcpErrorText detecta isError', Boolean(A.mcpErrorText({ isError: true, content: [{ text: 'x' }] })));
ok('mcpErrorText null quando ok', A.mcpErrorText({ content: [{ text: 'Work item 70154' }] }) === null);
rmSync(ws3, { recursive: true, force: true });

rmSync(ws, { recursive: true, force: true });
rmSync(ws2, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-azure-cards: tudo ok');
  process.exit(0);
}
console.error('  FAIL azure-cards:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
