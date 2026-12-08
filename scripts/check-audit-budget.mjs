#!/usr/bin/env node
/**
 * check-audit-budget.mjs — o orçamento não pode condenar o produto.
 *
 * Reproduz o cenário real que deixou 6 casos `INCONCLUSIVO`: três execuções
 * gastas em erro de premissa do spec. O teste prova que (a) o teto continua
 * valendo, (b) execução sem teste não consome orçamento, (c) reauditoria exige
 * motivo e (d) o isolamento por CT existe.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  parseBudgetLog,
  serializeBudgetLog,
  currentRound,
  canRun,
  recordRun,
  perCaseCommands,
  describeBudget,
} = await import(path.join(RAIZ, 'dist', 'audit', 'RunBudget.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const T0 = '2026-12-08T10:00:00Z';
const vazio = parseBudgetLog('');

// ── estado inicial ──────────────────────────────────────────────────────────
ok('log vazio: nenhuma rodada', vazio.rounds.length === 0);
ok('log vazio permite rodar', canRun(vazio, 3).allowed === true);
ok('log vazio: estado rodada-inexistente', canRun(vazio, 3).state === 'rodada-inexistente');

// ── teto vale ───────────────────────────────────────────────────────────────
let log = vazio;
for (let i = 0; i < 3; i++) {
  log = recordRun(log, { startedAt: T0, totalTests: 25, exitCode: 1 }).log;
}
ok('3 execuções contadas => esgotado', canRun(log, 3).allowed === false, canRun(log, 3).reason);
ok('esgotado informa 3/3', canRun(log, 3).used === 3 && canRun(log, 3).max === 3);
ok(
  'mensagem de esgotado manda classificar e usar reauditoria',
  /classifique/i.test(canRun(log, 3).reason) && /reauditoria/i.test(canRun(log, 3).reason),
  canRun(log, 3).reason,
);

// ── execução que não rodou teste NÃO consome orçamento (o bug do relatório) ──
let semTeste = vazio;
semTeste = recordRun(semTeste, { startedAt: T0, totalTests: 0, exitCode: 1 }).log;
ok('execução com 0 teste não conta', currentRound(semTeste)?.runs[0]?.counted === false);
ok('0 teste => orçamento intacto', canRun(semTeste, 3).used === 0);
ok('3 execuções sem teste ainda permitem rodar', (() => {
  let l = vazio;
  for (let i = 0; i < 3; i++) l = recordRun(l, { startedAt: T0, totalTests: 0, exitCode: 1 }).log;
  return canRun(l, 3).allowed === true;
})());

// ── reauditoria ─────────────────────────────────────────────────────────────
ok(
  'reauditoria abre rodada mesmo com orçamento esgotado',
  canRun(log, 3, { reauditoria: 'rework entregue' }).allowed === true,
  JSON.stringify(canRun(log, 3, { reauditoria: 'rework entregue' })),
);
ok(
  'reauditoria exige motivo real',
  canRun(log, 3, { reauditoria: 'ab' }).allowed === false,
  canRun(log, 3, { reauditoria: 'ab' }).reason,
);

const comReauditoria = recordRun(log, {
  startedAt: T0,
  totalTests: 25,
  exitCode: 0,
}, { reauditoria: 'rework 59076 aplicado' }).log;
ok('reauditoria vira rodada 2', currentRound(comReauditoria)?.index === 2, String(currentRound(comReauditoria)?.index));
ok('rodada 2 guarda o motivo', currentRound(comReauditoria)?.reason === 'rework 59076 aplicado');
ok('rodada 2 começa com 0 usado', canRun(comReauditoria, 3).used === 1); // já registrou 1
ok(
  'rodada 2 tem orçamento próprio',
  canRun(comReauditoria, 3).allowed === true,
  JSON.stringify(canRun(comReauditoria, 3)),
);

// ── serialização ida e volta ────────────────────────────────────────────────
const texto = serializeBudgetLog(comReauditoria);
const relido = parseBudgetLog(texto);
ok('serializa e relê o mesmo número de rodadas', relido.rounds.length === comReauditoria.rounds.length, texto);
ok(
  'serializa e relê os mesmos registros',
  JSON.stringify(relido) === JSON.stringify(comReauditoria),
  JSON.stringify(relido),
);
ok('log serializado descreve o estado', /rodada 2\/2 · 1\/3/.test(describeBudget(comReauditoria, 3)), describeBudget(comReauditoria, 3));
ok(
  'log tolera linha corrompida',
  parseBudgetLog('lixo qualquer\nexec 1 2026-12-08T10:00:00Z grep= exit=1 counted=sim').rounds[0]?.runs.length === 1,
);

// ── isolamento por CT ───────────────────────────────────────────────────────
const cmds = perCaseCommands([{ id: 'CT-001' }, { id: 'CT-007' }], 'npx playwright test');
ok('isola um comando por CT', cmds.length === 2);
ok('cada comando filtra o próprio CT', cmds[0]?.command.includes('CT-001') === true);
ok(
  'erro de premissa em CT-001 não remove CT-007 da lista',
  cmds.some((c) => c.id === 'CT-007'),
  JSON.stringify(cmds),
);

if (falhas.length > 0) {
  console.error(`\ncheck-audit-budget: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-budget: tudo ok');
