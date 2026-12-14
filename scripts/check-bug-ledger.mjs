#!/usr/bin/env node
/**
 * check-bug-ledger.mjs — bug só fecha com EVIDÊNCIA de reteste (missão §4.9).
 *
 * Prova:
 *  1. `recordFailure` cria BUG-001 e deduplica por ct+where;
 *  2. `markAwaitingRetest` NÃO fecha;
 *  3. `retest(pass sem evidência)` NÃO fecha;
 *  4. `retest(pass com evidência)` fecha (`reteste-passou`);
 *  5. `retest(fail)` reabre (`reteste-falhou`);
 *  6. `openBugs` só exclui fechado/descartado;
 *  7. mutação negativa: "alguém disse que corrigiu" (awaiting) continua aberto.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = await import(path.join(RAIZ, 'dist', 'audit', 'BugLedger.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

let ledger = { id: '70154', bugs: [] };
const r1 = L.recordFailure(ledger, { ct: 'CT-002', title: 'Rótulo repetido', where: 'helpers/x.ts:10', severity: 'P2' });
ledger = r1.ledger;
ok('cria BUG-001', r1.bug.id === 'BUG-001', r1.bug.id);
ok('status inicial aberto', r1.bug.status === 'aberto');

// dedupe
const r2 = L.recordFailure(ledger, { ct: 'CT-002', title: 'outro', where: 'helpers/x.ts:10' });
ok('deduplica por ct+where', r2.created === false && r2.ledger.bugs.length === 1);

// markAwaitingRetest não fecha
ledger = L.markAwaitingRetest(ledger, 'BUG-001', 'corrigido pelo dev');
ok('awaiting-reteste NÃO fecha', L.openBugs(ledger).length === 1);

// retest pass sem evidência não fecha
ledger = L.retest(ledger, 'BUG-001', { status: 'pass' });
ok('retest pass sem evidência NÃO fecha', ledger.bugs[0].status !== 'reteste-passou', ledger.bugs[0].status);

// retest pass COM evidência fecha
ledger = L.retest(ledger, 'BUG-001', { status: 'pass', evidence: 'ct-002-rodada2.png; DOM ok' });
ok('retest pass com evidência fecha', ledger.bugs[0].status === 'reteste-passou', ledger.bugs[0].status);
ok('openBugs exclui o fechado', L.openBugs(ledger).length === 0);

// retest fail reabre
let l2 = { id: '70154', bugs: [] };
l2 = L.recordFailure(l2, { ct: 'CT-005', title: 'PDF', where: 'helpers/y.ts:20' }).ledger;
l2 = L.markAwaitingRetest(l2, 'BUG-001');
l2 = L.retest(l2, 'BUG-001', { status: 'fail', evidence: 'ct-005 falhou ainda' });
ok('retest fail => reteste-falhou (reabre)', l2.bugs[0].status === 'reteste-falhou', l2.bugs[0].status);
ok('openBugs inclui o reaberto', L.openBugs(l2).length === 1);

// ── syncBugsWithResults: fail → bug (com fila) → reteste → fecha ───────────
let s = { id: '70154', bugs: [] };
const sr1 = L.syncBugsWithResults(s, [{ ct: 'CT-004', status: 'fail', evidence: 'AssertionError: x' }], {
  queueFor: (ct) => (ct === 'CT-004' ? 'Backend' : undefined),
});
ok('sync: fail cria bug com queue da filha', sr1.ledger.bugs.length === 1 && sr1.ledger.bugs[0].queue === 'Backend', JSON.stringify(sr1.ledger.bugs));
ok('sync: transição reportada (aberto)', sr1.changes[0]?.transition === 'aberto', JSON.stringify(sr1.changes));

// bug em aguardando-reteste + CT passou COM evidência => fecha
let s2 = L.markAwaitingRetest(sr1.ledger, sr1.ledger.bugs[0].id);
const sr2 = L.syncBugsWithResults(s2, [{ ct: 'CT-004', status: 'pass', evidence: 'ct-004 rodada2 ok' }]);
ok('sync: reteste com pass+evidência fecha', sr2.ledger.bugs[0].status === 'reteste-passou', sr2.ledger.bugs[0].status);
ok('sync: transição reteste-passou', sr2.changes[0]?.transition === 'reteste-passou', JSON.stringify(sr2.changes));

// bug em aguardando-reteste + CT AINDA falhou => reabre
let s3 = L.markAwaitingRetest({ id: '70154', bugs: [sr1.ledger.bugs[0]] }, sr1.ledger.bugs[0].id);
const sr3 = L.syncBugsWithResults(s3, [{ ct: 'CT-004', status: 'fail', evidence: 'ainda falha' }]);
ok('sync: reteste com fail reabre', sr3.ledger.bugs[0].status === 'reteste-falhou', sr3.ledger.bugs[0].status);

// bug aberto (não em reteste) cujo CT passou NÃO fecha sozinho
let s4 = { id: '70154', bugs: [sr1.ledger.bugs[0]] };
const sr4 = L.syncBugsWithResults(s4, [{ ct: 'CT-004', status: 'pass', evidence: 'passou' }]);
ok('sync: aberto + pass NÃO fecha sem reteste declarado', sr4.ledger.bugs[0].status === 'aberto', sr4.ledger.bugs[0].status);

// render
ok('render cita o bug', /BUG-001/.test(L.renderBugLedger(ledger)));

if (falhas.length === 0) {
  console.log('\ncheck-bug-ledger: tudo ok');
  process.exit(0);
}
console.error('  FAIL bug-ledger:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
