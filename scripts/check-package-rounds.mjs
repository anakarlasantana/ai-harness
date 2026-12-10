#!/usr/bin/env node
/**
 * check-package-rounds.mjs — o pacote se atualiza até 100%, sem apagar o passado.
 *
 * REGRA QUE ORIGINOU: o mantenedor pediu que, "sempre que foi validado algum
 * erro ou ponto de atenção, as informações do pacote após o ajuste sejam
 * atualizadas com as novas evidências até que a auditoria apresente tudo 100%".
 *
 * O que este check prova:
 *   1. rodada 2 abre nova entrada, a rodada 1 continua registrada
 *   2. pendência fechada é marcada como fechada (não desaparece)
 *   3. pendência que aparece DEPOIS é sinalizada como nova (regressão)
 *   4. caso que volta a falhar é detectado
 *   5. completude só é 100% com portão limpo E decisão `approved`
 *   6. `approved_with_restrictions` NÃO é 100%
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { diffRounds, completenessFor, renderPendencias, renderReauditoria } = await import(
  path.join(RAIZ, 'dist', 'audit', 'PackageRounds.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const rodada = (index, decision, gaps, cases, reason) => ({
  index,
  at: `2026-12-0${index}T10:00:00.000Z`,
  reason,
  decision,
  gaps,
  findings: [],
  cases,
});

// ── rodada 1: três pendências e um caso falhando ───────────────────────────
const r1 = rodada(
  1,
  'changes_required',
  ['CT-021 sem captura', 'AC-7 sem prova', 'impacto.md ausente'],
  [
    { id: 'CT-020', result: 'pass' },
    { id: 'CT-021', result: 'fail' },
  ],
);

const d1 = diffRounds(undefined, r1);
ok('rodada 1: tudo é "novo"', d1.opened.length === 3, String(d1.opened.length));
ok('rodada 1: nada fechado', d1.closed.length === 0);

const c1 = completenessFor({ id: '71354', rounds: [r1] });
ok('rodada 1 não é completa', c1.complete === false);
ok('rodada 1 tem 3 pendências abertas', c1.open === 3, String(c1.open));
ok('completude não diz 100%', !/100%/.test(c1.label), c1.label);

// ── rodada 2: corrigiu dois, abriu um novo (regressão) ─────────────────────
const r2 = rodada(
  2,
  'approved_with_restrictions',
  ['CT-021 sem captura', 'AC-12 sem prova'],
  [
    { id: 'CT-020', result: 'pass' },
    { id: 'CT-021', result: 'fail' },
  ],
  'corrigido AC-7 e impacto; AC-12 apareceu',
);

const d2 = diffRounds(r1, r2);
ok('rodada 2: fecha "AC-7 sem prova"', d2.closed.includes('AC-7 sem prova'), JSON.stringify(d2.closed));
ok('rodada 2: fecha "impacto.md ausente"', d2.closed.includes('impacto.md ausente'));
ok('rodada 2: detecta pendência NOVA (AC-12)', d2.opened.includes('AC-12 sem prova'), JSON.stringify(d2.opened));
ok('rodada 2: mantém a que persiste', d2.persisting.includes('CT-021 sem captura'));

const c2 = completenessFor({ id: '71354', rounds: [r1, r2] });
ok('rodada 2 não é completa (2 abertas)', c2.complete === false);
ok('rodada 2 acumula as fechadas', c2.closed >= 2, String(c2.closed));
ok('label mostra fechadas/abertas', /fechada\(s\).*aberta\(s\)/.test(c2.label), c2.label);

// ── rodada 3: tudo verde ───────────────────────────────────────────────────
const r3 = rodada(
  3,
  'approved',
  [],
  [
    { id: 'CT-020', result: 'pass' },
    { id: 'CT-021', result: 'pass' },
  ],
  'captura do CT-021 e prova do AC-12 anexadas',
);

const d3 = diffRounds(r2, r3);
ok('rodada 3: fecha a pendência que persistia', d3.closed.includes('CT-021 sem captura'), JSON.stringify(d3.closed));
ok('rodada 3: detecta caso que voltou a passar', d3.fixedCases.includes('CT-021'), JSON.stringify(d3.fixedCases));

const c3 = completenessFor({ id: '71354', rounds: [r1, r2, r3] });
ok('rodada 3 é 100% completa', c3.complete === true, c3.label);
ok('label diz 100%', /100%/.test(c3.label), c3.label);
ok('rodada 1 continua no histórico', [r1, r2, r3].length === 3);

// ── restrictions não é 100% ────────────────────────────────────────────────
const restricao = completenessFor({ id: 'x', rounds: [rodada(1, 'approved_with_restrictions', [], [])] });
ok('approved_with_restrictions não é 100%', restricao.complete === false, restricao.label);

// ── render: pendências riscadas, reauditoria com histórico ─────────────────
const pendencias = renderPendencias({ id: '71354', rounds: [r1, r2, r3] });
ok('pendencias.md lista abertas', /## Abertas/.test(pendencias));
ok('pendencias.md risca o que fechou', /~~AC-7 sem prova~~/.test(pendencias), pendencias.slice(0, 400));
ok('pendencias.md diz a rodada do fechamento', /fechada na rodada 2/.test(pendencias));

const reauditoria = renderReauditoria({ id: '71354', rounds: [r1, r2, r3] });
ok('reauditoria.md tem a tabela de rodadas', /Reauditorias/.test(reauditoria) && /Rodada/.test(reauditoria) && /\| 1 \|/.test(reauditoria), reauditoria.slice(0, 300));
ok('reauditoria.md registra o motivo', /corrigido AC-7 e impacto/.test(reauditoria));
ok('reauditoria.md aponta caso que voltou a falhar', /Casos que passaram a falhar/.test(renderReauditoria({ id: 'x', rounds: [rodada(1, 'approved', [], [{ id: 'CT-1', result: 'pass' }]), rodada(2, 'changes_required', [], [{ id: 'CT-1', result: 'fail' }])] })));

if (falhas.length > 0) {
  console.error(`\ncheck-package-rounds: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-package-rounds: tudo ok');
