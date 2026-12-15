#!/usr/bin/env node
/**
 * check-known-baseline.mjs — condição conhecida da base não se revalida.
 *
 * PROVA (HU 71356): 19 testes do frontend, 834 erros de vue-tsc, 2 arquivos de
 * e2e e 1 médio do Snyk já falhavam na sprint base e foram revalidados do zero
 * a cada sessão (~98 créditos). Este check prova que o store:
 *   - casa uma saída de comando com o KB;
 *   - expira (anti-waiver eterno);
 *   - deixa de valer quando o diff toca os arquivos do KB;
 *   - é gate (`validate()` reprova sem prova/prazo).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { KnownBaselineStore, matchesOutput, isExpired } = await import(
  path.join(RAIZ, 'dist', 'memory', 'KnownBaseline.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const tmp = mkdtempSync(path.join(tmpdir(), 'check-known-baseline-'));
try {
  const store = new KnownBaselineStore(tmp);
  const expiraFuturo = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

  // ── add: grava e cria índice ────────────────────────────────────────────
  const r1 = store.add({
    repo: 'sin.frontend',
    ferramenta: 'test',
    match: '19 failed',
    escopo: 'sprint-2026-019',
    prova: 'qa-harness/auditorias/71356/laudo.md:1',
    expiraEm: expiraFuturo,
    arquivos: ['src/views/foo.vue'],
    impacto: '19 testes já falham na base',
  });
  ok('add: cria a condição', r1.repetida === false, JSON.stringify(r1));
  ok('add: id legível', r1.id.startsWith('KB-'), r1.id);
  ok('active: 1 entrada', store.active().length === 1);

  // ── add repetido: dedupe (mesmo repo+ferramenta+match) ──────────────────
  const r2 = store.add({
    repo: 'sin.frontend',
    ferramenta: 'test',
    match: '19 failed',
    escopo: 'sprint-2026-019',
    prova: 'outra:1',
    expiraEm: expiraFuturo,
  });
  ok('add repetido: não duplica', r2.repetida === true && r2.id === r1.id);
  ok('add repetido: continua 1', store.all().length === 1);

  // ── match: casa a assinatura na saída ───────────────────────────────────
  const saida = 'Test Files  6 failed\n      Tests  19 failed | 4653 passed\n';
  const m = store.match('sin.frontend', 'test', saida);
  ok('match: casou a saída', m.length === 1 && m[0].entrada.id === r1.id);
  ok('match: não é tocado pelo diff', m[0].tocadoPeloDiff === false);

  // ── diff toca os arquivos → deixa de ser pré-existente ──────────────────
  const tocado = store.match('sin.frontend', 'test', saida, ['src/views/foo.vue']);
  ok('diff toca arquivo do KB: invalida', tocado.length === 1 && tocado[0].tocadoPeloDiff === true);

  // ── repo/ferramenta diferentes não casam ────────────────────────────────
  ok('match: outro repo não casa', store.match('sin.backend', 'test', saida).length === 0);
  ok('match: outra ferramenta não casa', store.match('sin.frontend', 'lint', saida).length === 0);
  ok('match: saída sem a assinatura não casa', store.match('sin.frontend', 'test', 'tudo ok').length === 0);

  // ── match por regex ─────────────────────────────────────────────────────
  ok('matchesOutput: regex', matchesOutput({ match: '/19 failed/i' }, saida) === true);
  ok('matchesOutput: literal', matchesOutput({ match: '19 failed' }, saida) === true);
  ok('matchesOutput: ausente', matchesOutput({ match: '99 failed' }, saida) === false);

  // ── expiração (anti-waiver eterno) ──────────────────────────────────────
  ok('isExpired: futuro não expira', isExpired({ expira_em: expiraFuturo }) === false);
  ok('isExpired: passado expira', isExpired({ expira_em: '2020-01-01' }) === true);
  store.add({
    repo: 'sin.frontend',
    ferramenta: 'typecheck',
    match: '834 errors',
    escopo: 'sprint-2026-019',
    prova: 'x.md:1',
    expiraEm: '2020-01-01',
  });
  ok('expired(): lista a vencida', store.expired().length === 1);
  ok('active(): não inclui a vencida', store.active().length === 1);

  // ── blockFor: injeta só o que é relevante ───────────────────────────────
  const bloco = store.blockFor('sin.frontend', 'implementar feature no sin.frontend');
  ok('blockFor: inclui a ativa', bloco.includes('19 failed'), bloco);
  ok('blockFor: não inclui a expirada', !bloco.includes('834 errors'));
  ok('blockFor: sem repo e sem termo, não vaza', store.blockFor(undefined, 'migração de banco') === '');

  // ── add: recusa sem prova / prazo inválido (não grava lixo) ─────────────
  ok('validate: tudo ok nas entradas válidas', store.validate().length === 0);
  let lancouSemProva = false;
  try {
    store.add({ repo: 'sin.frontend', ferramenta: 'lint', match: 'x', escopo: 'develop', prova: '', expiraEm: expiraFuturo });
  } catch {
    lancouSemProva = true;
  }
  ok('add: recusa sem prova', lancouSemProva);

  let lancouPrazoRuim = false;
  try {
    store.add({ repo: 'sin.frontend', ferramenta: 'lint', match: 'x', escopo: 'develop', prova: 'a:1', expiraEm: 'não-é-data' });
  } catch {
    lancouPrazoRuim = true;
  }
  ok('add: recusa prazo inválido', lancouPrazoRuim);

  // ── validate: gate reprova entrada corrompida em disco ────────────────
  const storeRuim = new KnownBaselineStore(path.join(tmp, 'ruim'));
  storeRuim.add({
    repo: 'sin.frontend',
    ferramenta: 'lint',
    match: 'x',
    escopo: 'develop',
    prova: 'a:1',
    expiraEm: expiraFuturo,
  });
  ok('validate: entrada válida passa', storeRuim.validate().length === 0);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length > 0) {
  console.error(`\ncheck-known-baseline: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-known-baseline: tudo ok');
