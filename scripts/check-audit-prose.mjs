#!/usr/bin/env node
/**
 * check-audit-prose.mjs — a dívida de prosa entra no portão como número.
 *
 * A regra da Tan (2:58) aplicada ao próprio relatório: regra que já poderia ser
 * check é dívida medida, não parágrafo bonito. O teste usa o `AGENTS.md` real do
 * workspace quando ele existe.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluateProseDebt, auditProseFile, renderProseDebt } = await import(
  path.join(RAIZ, 'dist', 'audit', 'ProseGate.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const report = (over = {}) => ({
  arquivo: 'AGENTS.md',
  total: 10,
  lintExistente: [],
  lintNova: [],
  julgamento: [],
  ...over,
});

const regra = (texto) => ({ texto, origem: `AGENTS.md:${texto.length}`, verdict: 'lint-nova' });

// ── cálculo ─────────────────────────────────────────────────────────────────
const semDivida = evaluateProseDebt(report({ julgamento: [regra('a')] }));
ok('só julgamento => veredicto ok', semDivida.veredicto === 'ok', JSON.stringify(semDivida));
ok('dívida é proporcional', semDivida.debtRatio === 0);

const comDivida = evaluateProseDebt(
  report({ lintExistente: [regra('b')], lintNova: [regra('c')], julgamento: [regra('d')] }),
);
ok('lint existente + nova => divida', comDivida.veredicto === 'divida', JSON.stringify(comDivida));
ok('dívida conta as duas categorias', comDivida.debtRatio === 2 / 10, String(comDivida.debtRatio));

const excessiva = evaluateProseDebt(
  report({
    total: 10,
    lintExistente: [regra('a'), regra('b')],
    lintNova: [regra('c'), regra('d'), regra('e'), regra('f')],
    julgamento: [regra('g')],
  }),
);
ok('muita prosa convertível => excessiva', excessiva.veredicto === 'excessiva', JSON.stringify(excessiva));
ok('exemplos acionáveis listados', excessiva.examples.length > 0, JSON.stringify(excessiva.examples));
ok('exemplos citam origem', excessiva.examples[0]?.includes('AGENTS.md:'), excessiveDetail(excessiva));

function excessiveDetail(d) {
  return JSON.stringify(d.examples);
}

ok(
  'teto configurável muda o veredicto',
  evaluateProseDebt(report({ lintNova: [regra('a')] }), { maxDebt: 2 }).veredicto === 'ok',
);

ok('relatório vazio é dito, não aprovado', evaluateProseDebt(report({ total: 0 })).detail.includes('nenhuma regra'));

// ── leitura de arquivo real ─────────────────────────────────────────────────
const AGENTS_IN = process.env.HARNESS_AGENTS_FILE ?? '/home/sn-387116/Documents/IN/AGENTS.md';
if (existsSync(AGENTS_IN)) {
  const conteudo = readFileSync(AGENTS_IN, 'utf8');
  const divida = auditProseFile(conteudo, 'AGENTS.md');

  ok('lê regras do AGENTS.md real', divida.total > 5, String(divida.total));
  console.log(`       ${divida.total} regra(s) · ${divida.detail}`);
  ok(
    'classifica cada regra em uma das três categorias',
    divida.lintExistente + divida.lintNova + divida.julgamento === divida.total,
    `${divida.lintExistente}+${divida.lintNova}+${divida.julgamento} != ${divida.total}`,
  );

  const md = renderProseDebt(divida);
  ok('render mostra o número', /regra\(s\) poderiam ser determinísticas|nenhuma regra/.test(md) || md.includes('Prosa × determinismo'));
  ok('render não inventa ✅ quando há dívida', divida.veredicto === 'ok' || !md.startsWith('✅'));
}

if (falhas.length > 0) {
  console.error(`\ncheck-audit-prose: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-prose: tudo ok');
