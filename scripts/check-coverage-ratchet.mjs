#!/usr/bin/env node
/**
 * check-coverage-ratchet.mjs — U5 (PHASE-00): a catraca de cobertura (D9/COV-02).
 *
 * Re-roda a cobertura dos checks da Fase 0 e reprova se a cobertura de um
 * módulo-alvo CAIR abaixo do baseline (que representa "para cada módulo tocado,
 * a cobertura não pode regredir").
 *
 * É LENTO (roda os 13 checks + c8), por isso NÃO entra no `check:all`: roda no
 * gate da fase. A mutação negativa (COV-02) é: comentar/remover um check reduz
 * a cobertura do módulo correspondente e faz esta catraca reprovar.
 *
 * Uso: node scripts/check-coverage-ratchet.mjs [--baseline <caminho>]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseArg = process.argv.indexOf('--baseline');
const BASELINE = baseArg >= 0 ? process.argv[baseArg + 1] : path.join(RAIZ, 'docs', 'implementation-evidence', 'PHASE-00', 'coverage-baseline.json');

if (!existsSync(BASELINE)) {
  console.error(`check-coverage-ratchet: baseline ausente em ${BASELINE}. Rode \`npm run coverage\` primeiro.`);
  process.exit(1);
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));

// Re-gera a cobertura atual em um arquivo temporário e lê de lá.
const tmp = path.join(path.dirname(BASELINE), 'coverage-current.json');
try {
  execFileSync(process.execPath, [path.join(RAIZ, 'scripts', 'coverage-report.mjs'), '--out', tmp], {
    cwd: RAIZ,
    stdio: 'ignore',
    timeout: 180_000,
  });
} catch (err) {
  process.stderr.write(`check-coverage-ratchet: falha ao gerar cobertura (${(err).message})\n`);
  process.exit(1);
}

const current = JSON.parse(readFileSync(tmp, 'utf8'));

const falhas = [];
for (const [mod, base] of Object.entries(baseline.files)) {
  const cur = current.files[mod];
  if (!cur) {
    falhas.push(`${mod}: módulo ausente da cobertura atual (regressão)`);
    continue;
  }
  for (const met of ['statements', 'branches', 'functions']) {
    const b = base[met];
    const c = cur[met];
    // A catraca é sobre COBERTURA (não total): se o baseline tinha X coberto,
    // cair abaixo de X é regressão. Tolerância de 0 (percentual exato).
    if (c.covered < b.covered) {
      falhas.push(`${mod}.${met}: coberto caiu de ${b.covered} para ${c.covered} (baseline ${b.covered})`);
    }
  }
}

// limpa o arquivo temporário
try { unlinkSync(tmp); } catch {}

if (falhas.length > 0) {
  console.error(`\ncheck-coverage-ratchet: ${falhas.length} regressão(ões) de cobertura:`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}

const mods = Object.keys(baseline.files).length;
console.log(`check-coverage-ratchet: tudo ok (${mods} módulo(s)-alvo sem regressão de cobertura)`);
