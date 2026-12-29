#!/usr/bin/env node
/**
 * coverage-report.mjs — U5 (PHASE-00): gera a cobertura de referência dos
 * módulos-alvo (seção 3.2) usando NODE_V8_COVERAGE + c8 (H8 = devDependency).
 *
 * Roda SÓ os checks da Fase 0 (focados, conforme decisão do responsável),
 * agrega com `c8 report` (mapeia para .ts via source maps) e grava
 * `docs/implementation-evidence/PHASE-00/coverage-baseline.json`.
 *
 * Uso: node scripts/coverage-report.mjs [--out <caminho>]
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Checks focados da Fase 0 (U1..U4), que exercitam os módulos-alvo da 3.2.
const CHECKS = [
  'check:fakes',
  'check:session-deps',
  'check:orchestrator-core',
  'check:retry-policy',
  'check:exec-safe',
  'check:mcp-runtime',
  'check:execution-memory',
  'check:qa-loop',
  'check:openai-provider',
  'check:claude-provider',
  'check:kiro-provider',
  'check:context-assembler',
  'check:endpoint-resolver',
];

// Módulos-alvo da seção 3.2 (caminhos relativos ao RAIZ, no formato do c8).
const MODULES = [
  'src/engine/Orchestrator.ts',
  'src/engine/CommandRunner.ts',
  'src/providers/RetryPolicy.ts',
  'src/providers/OpenAIProvider.ts',
  'src/providers/ClaudeProvider.ts',
  'src/providers/KiroProvider.ts',
  'src/providers/ProviderFactory.ts',
  'src/mcp/McpClient.ts',
  'src/mcp/McpManager.ts',
  'src/mcp/McpRegistry.ts',
  'src/memory/ExecutionMemory.ts',
];

const outArg = process.argv.indexOf('--out');
const OUT = outArg >= 0 ? process.argv[outArg + 1] : path.join(RAIZ, 'docs', 'implementation-evidence', 'PHASE-00', 'coverage-baseline.json');

// 1) pasta temporária para o NODE_V8_COVERAGE
const tmpDir = mkdtempSync(path.join(tmpdir(), 'harness-cov-'));
const tempSrc = path.join(tmpDir, 'src');
mkdirSync(tempSrc, { recursive: true });

const mkErr = (label, err) => new Error(`${label}: ${err.stdout ?? ''}${err.stderr ?? ''}${err.message ?? err}`);

// 2) roda cada check com cobertura ativada (NODE_V8_COVERAGE herda p/ subprocessos)
let ran = 0;
for (const ck of CHECKS) {
  try {
    execFileSync('npm', ['run', '--silent', ck], {
      cwd: RAIZ,
      stdio: 'ignore',
      env: { ...process.env, NODE_V8_COVERAGE: tempSrc },
      timeout: 120_000,
    });
    ran++;
  } catch (err) {
    // cobertura nunca derruba o baseline; registra o check que falhou
    const e = err;
    process.stderr.write(`coverage-report: ${ck} falhou (${e.status ?? e.message})\n`);
  }
}
process.stderr.write(`coverage-report: ${ran}/${CHECKS.length} checks rodaram com cobertura.\n`);

// 3) agrega com c8 report (json), apontando para o temp-directory
// Sem `--include`/`--exclude-after-remap`: o c8 remapeia naturalmente `dist/*.js`
// -> `src/*.ts` via source maps. Filtrar aqui por `dist/**` quebrava o remap
// (o resultado vira `src/**`, não `dist/**`).
const reportsDir = path.join(tmpDir, 'out');
execFileSync('npx', ['c8', 'report', '--temp-directory', tempSrc, '--reporter=json', '--reports-dir', reportsDir, '--exclude', 'node_modules/**', '--exclude', 'scripts/**'], {
  cwd: RAIZ,
  stdio: 'ignore',
});

const summaryPath = path.join(reportsDir, 'coverage-final.json');
if (!existsSync(summaryPath)) {
  process.stderr.write('coverage-report: c8 não gerou coverage-final.json (nenhum dado de cobertura?).\n');
  rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));

// 4) consolida por arquivo .ts (c8 remapeia p/ src/*.ts; filtra os alvos).
// O coverage-final.json usa o formato istanbul: statementMap/branchMap/fnMap +
// arrays de hits (s/b/f). Calculamos total/covered/pct de cada métrica.
function findFile(entryPath) {
  for (const m of MODULES) {
    if (entryPath.replace(/\\/g, '/').endsWith(m)) return m;
  }
  return null;
}

function metric(hits) {
  // hits: array ou objeto indexado → conta quantos > 0
  const arr = Array.isArray(hits) ? hits : Object.values(hits);
  const total = hits && typeof hits === 'object'
    ? (Array.isArray(hits) ? hits.length : Object.keys(hits).length)
    : 0;
  const covered = (Array.isArray(hits) ? hits : Object.values(hits ?? {})).filter((v) => (Array.isArray(v) ? v.some((x) => x > 0) : v > 0)).length;
  const pct = total > 0 ? ((covered / total) * 100) : 0;
  return { total, covered, pct: Number(pct.toFixed(2)) };
}

const baseline = { generatedAt: new Date().toISOString(), checks: [...CHECKS], files: {} };
for (const [fp, data] of Object.entries(summary)) {
  const rel = findFile(fp);
  if (!rel) continue;
  // statements = proxy de linhas (s); branches = b (pares); functions = f
  baseline.files[rel] = {
    statements: metric(data.s),
    branches: metric(data.b),
    functions: metric(data.f),
  };
}

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
process.stderr.write(`coverage-report: ${Object.keys(baseline.files).length} módulo(s)-alvo no baseline → ${OUT}\n`);

rmSync(tmpDir, { recursive: true, force: true });
process.exit(0);
