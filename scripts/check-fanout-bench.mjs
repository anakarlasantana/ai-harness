#!/usr/bin/env node
/**
 * check-fanout-bench.mjs — a simulação prova que o fan-out é mais rápido.
 *
 * Etapa 5: roda `bench-fanout.mjs` em modo paralelo e sequencial (provider fake,
 * 0 crédito) e exige que o paralelo seja mais rápido e que o crédito seja o
 * mesmo (crédito não depende do modo).
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const run = (extraEnv) =>
  execFileSync(process.execPath, [path.join(RAIZ, 'scripts', 'bench-fanout.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, BENCH_LATENCA_MS: '60', ...extraEnv },
  });

const parseTotal = (out) => {
  const m = /TOTAL[^\n]*?(\d+)ms\s+—\s+([\d.]+)/.exec(out);
  return m ? { ms: Number(m[1]), cred: Number(m[2]) } : null;
};

const par = parseTotal(run({}));
const seq = parseTotal(run({ BENCH_SEQUENCIAL: '1' }));

ok('bench paralelo: TOTAL extraído', Boolean(par), JSON.stringify(par));
ok('bench sequencial: TOTAL extraído', Boolean(seq), JSON.stringify(seq));
ok('paralelo é mais rápido que o sequencial', par && seq && par.ms < seq.ms, `${par?.ms}ms vs ${seq?.ms}ms`);
ok('crédito é o mesmo nos dois modos (não depende do modo)', par && seq && Math.abs(par.cred - seq.cred) < 0.01, `${par?.cred} vs ${seq?.cred}`);
ok('paralelo ≤ 50% do sequencial (2× ou mais rápido)', par && seq && par.ms <= seq.ms * 0.5, `${par?.ms}ms vs ${seq?.ms}ms`);

if (falhas.length > 0) {
  console.error(`\ncheck-fanout-bench: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-fanout-bench: tudo ok');
