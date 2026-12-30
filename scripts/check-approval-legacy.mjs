#!/usr/bin/env node
/**
 * check-approval-legacy.mjs — U8 (PHASE-00) T-GAP-14/15/16: caracteriza a
 * forja de aprovação NO COMPORTAMENTO ATUAL (`@legacy`), tudo em `mktemp -d`.
 *
 * T-GAP-14: frontmatter forjado (`estado: aprovado` + `aprovado_sha` correto)
 *   libera G1 — sem aprovação humana real (não há assinatura ainda, D2 é 1B).
 * T-GAP-15: `specApproved: true` concede `remote-write` em `resolveAuthorization`.
 * T-GAP-16: `script(1)` aprova (pseudo-TTY) — só se `script` existir; senão SKIP.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { criteriaSha } = await import(path.join(RAIZ, 'dist', 'spec', 'SpecDocument.js'));
const { checkCodeGates } = await import(path.join(RAIZ, 'dist', 'spec', 'CodeGateCheck.js'));
const { resolveAuthorization } = await import(path.join(RAIZ, 'dist', 'audit', 'AuthorizationFile.js'));

const c = checker('check-approval-legacy');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-approval-'));

// ── T-GAP-14: frontmatter forjado libera G1 ────────────────────────────────
{
  const specId = '59151';
  const specDir = path.join(dir, 'spec', `${specId}-forjada`);
  mkdirSync(specDir, { recursive: true });

  // Critério + prova: o `sha` é criteriaSha(criterios) — o forjador calcula.
  const corpo = '## Critérios de aceite\n\n- **CA-1** — algo\n  prova: `unit:x`\n';
  const sha = criteriaSha([{ id: 'CA-1', texto: 'algo', prova: 'unit:x' }]);

  // Frontmatter FORJADO na mão: estado aprovado + sha correto, sem aprovação humana.
  const requisito = `---\nid: \"${specId}\"\nestado: aprovado\naprovado_por: forjador\naprovado_sha: ${sha}\naprovado_origem: declarado\naprovado_terminal: \"false\"\n---\n${corpo}`;
  writeFileSync(path.join(specDir, 'requisito.md'), requisito, 'utf8');

  const gates = checkCodeGates(dir, specId);
  // PHASE-01B U5 (D2, AUD-001 invertido): frontmatter forjado NÃO libera mais o G1
  // (sem registro assinado válido do ApprovalService).
  c.ok('approval: frontmatter forjado (estado+sha) NÃO libera G1 (invertido)', gates.ok === false, gates.motivos.join(' | '));
}

// ── T-GAP-15 (INVERTIDO na U1): specApproved NÃO concede remote-write ──────
{
  const auth = resolveAuthorization({ stateDir: path.join(dir, '.harness', 'state'), scope: 'remote-write', specApproved: true, nowSec: 1_700_000_000 });
  // PHASE-01A U1 (D3, AUD-003): spec aprovada não concede escopo. source=ausente.
  c.ok('approval: spec aprovada NÃO concede remote-write (invertido) ', auth.scopes.length === 0 && auth.source === 'ausente', auth.source);
}

// ── T-GAP-16: script(1) aprova (pseudo-TTY) — se `script` existir ───────────
{
  const temScript = (() => {
    const r = spawnSync('/bin/sh', ['-c', 'command -v script'], { encoding: 'utf8' });
    return r.status === 0 && Boolean(r.stdout?.trim());
  })();
  if (!temScript) {
    c.skip('approval: script(1) aprova', '`script` não está instalado; SKIP com motivo');
  } else {
    // T-GAP-16 INVERTIDO (AUD-002 fechado): o `script(1)` forja um pseudo-TTY.
    // Roda UM processo filho sob `script` que chama `environmentGuards({isTTY:true})`
    // — a cadeia de pais dele contém `script`, então a guarda tem de RECUSAR.
    const sonda = path.join(dir, 'sonda-guarda.mjs');
    writeFileSync(
      sonda,
      `import { environmentGuards } from ${JSON.stringify(path.join(RAIZ, 'dist', 'spec', 'HumanApproval.js'))};\n` +
        `process.stdout.write(JSON.stringify(environmentGuards({ isTTY: true, env: {} })));\n`,
      'utf8',
    );
    const r = spawnSync('script', ['-qec', `${process.execPath} ${sonda}`, '/dev/null'], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    const linha = (r.stdout ?? '').split(/\r?\n/).find((l) => l.includes('"ok"'));
    let resultado = null;
    try { resultado = JSON.parse(linha ?? ''); } catch { /* sem saída */ }
    c.ok('AUD-002 invertido: TTY fabricado (script(1)) NÃO passa na guarda', resultado !== null && resultado.ok === false && resultado.motivos.some((m) => /script\(1\)/.test(m)), JSON.stringify(resultado));
    // E a guarda num pai real (sem script) continua liberando (o caminho do humano).
    const { environmentGuards } = await import(path.join(RAIZ, 'dist', 'spec', 'HumanApproval.js'));
    const vazio = environmentGuards({ isTTY: true, env: {} });
    c.ok('guarda: TTY real (sem script na cadeia) libera', vazio.ok === true, vazio.motivos.join(' | '));
  }
}

rmSync(dir, { recursive: true, force: true });
c.end();
