#!/usr/bin/env node
/**
 * validate-expansion.mjs — carga de testes da EXPANSÃO (PHASE-02 .. PHASE-06).
 *
 * POR QUE existe: o `validate-delivery.mjs` cobre os checks de propósito da
 * PHASE-00/01A/01B/01C (segurança/entrega). A expansão agentic (tool runtime,
 * task runtime, supervisor, paralelismo, otimização) tem a sua própria lista de
 * checks de propósito — este script roda todos numa passada e emite um veredito
 * consolidado, no mesmo molde do `validate-delivery`.
 *
 * Uso: node scripts/validate-expansion.mjs [--no-full]   (--no-full = só os de propósito)
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Checks que provam o PROPÓSITO da expansão (PHASE-02 .. PHASE-06).
const PROPOSITO = [
  // PHASE-02 — tool runtime (registry/router/permissão/args/executor/trust/descoberta)
  'check-tool-registry', 'check-tool-router', 'check-tool-permission', 'check-arg-validator',
  'check-tool-executor', 'check-content-trust', 'check-tool-runtime', 'check-tool-discovery',
  'check-legacy-flags',
  // PHASE-03 — task runtime (grafo/store/plano/worktree/verificação/runner/run-cli/checkpoint)
  'check-task-graph', 'check-task-store', 'check-plan-to-graph', 'check-workspace-manager',
  'check-provider-signal-usage', 'check-verification-engine', 'check-task-runner',
  'check-run-cli', 'check-checkpoint-manager', 'check-agent-orientation',
  // PHASE-04 — supervisor (registro/alocação/limites/triagem/concessão/supervisor/consolidador/runtimes)
  'check-agent-registry', 'check-agent-manager', 'check-agents-limits', 'check-triage',
  'check-grant-descriptor', 'check-supervisor', 'check-consolidator', 'check-agent-runtimes',
  // PHASE-05 — paralelismo (runner paralelo/escopo/integração/rollback)
  'check-task-runner-parallel', 'check-scope-overlap', 'check-integration-manager',
  'check-parallel-rollback',
  // PHASE-06 — otimização (model router/orçamento/histórico/descoberta sob demanda)
  'check-model-router', 'check-budget-pool', 'check-history-compactor',
  'check-tool-discovery-ondemand',
  // wiring e Opção A do 6.4
  'check-orchestrator-wiring', 'check-runner-cline',
];

// Propósito de segurança/qualidade que a expansão também precisa respeitar.
const TRANSVERSAIS = ['check-security-bypass', 'check-coverage-ratchet', 'check-mutation'];

const resultados = [];
const rodar = (label, cmd, args, timeout = 300000) => {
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
for (const ck of TRANSVERSAIS) {
  rodar(ck, process.execPath, [path.join(RAIZ, 'scripts', `${ck}.mjs`)], 900000);
}
if (!noFull) rodar('npm run check (completo)', 'npm', ['run', '--silent', 'check'], 900000);

console.log('\n=== Carga de testes — propósito da EXPANSÃO (PHASE-02 .. PHASE-06) ===');
for (const r of resultados) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.label}${r.ok ? '' : ` (exit ${r.code})`}`);
const falhas = resultados.filter((r) => !r.ok);
console.log(`\n${resultados.length - falhas.length}/${resultados.length} ok · ${falhas.length} falha(s)`);
process.exit(falhas.length === 0 ? 0 : 1);
