#!/usr/bin/env node
/**
 * validate-delivery.mjs — carga de testes das etapas entregues (PHASE-00/01A/01B/01C).
 *
 * Roda a suíte (build+typecheck+check:all) e os checks de PROPÓSITO de segurança
 * (sandbox, approval Ed25519, MCP deny-by-default, execSafety, credential broker,
 * redactor, audit-log) numa passada, e emite um veredito consolidado.
 *
 * Uso: node scripts/validate-delivery.mjs [--no-full]   (--no-full = só os checks de propósito)
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');

// Checks que provam o PROPÓSITO das etapas entregues (1A/1B/1C).
const PROPOSITO = [
  'check-security-policy', 'check-redactor', 'check-audit-log', 'check-credential-broker',
  'check-sandbox', 'check-approval-service', 'check-approval-legacy', 'check-pending-endpoint',
  'check-mcp-runtime', 'check-orchestrator-core', 'check-exec-safe', 'check-umbrella',
  'check-openai-provider', 'check-claude-provider', 'check-kiro-provider', 'check-session-deps',
  'check-coverage-ratchet',
];

const resultados = [];
const rodar = (label, cmd, args, timeout = 180000) => {
  try {
    execFileSync(cmd, args, { cwd: RAIZ, stdio: 'pipe', timeout });
    resultados.push({ label, ok: true });
    return 0;
  } catch (err) {
    resultados.push({ label, ok: false, code: err.status ?? 1 });
    return err.status ?? 1;
  }
};

const noFull = process.argv.includes('--no-full');

  if (!noFull) {
    rodar('build', 'npm', ['run', '--silent', 'build']);
    rodar('typecheck', 'npm', ['run', '--silent', 'typecheck']);
  }
  for (const ck of PROPOSITO) {
    rodar(ck, process.execPath, [path.join(RAIZ, 'scripts', `${ck}.mjs`)]);
  }
  if (!noFull) rodar('npm run check (completo)', 'npm', ['run', '--silent', 'check'], 600000);

console.log('\n=== Carga de testes — propósito das etapas entregues ===');
for (const r of resultados) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.label}${r.ok ? '' : ` (exit ${r.code})`}`);
const falhas = resultados.filter((r) => !r.ok);
console.log(`\n${resultados.length - falhas.length}/${resultados.length} ok · ${falhas.length} falha(s)`);
process.exit(falhas.length === 0 ? 0 : 1);
