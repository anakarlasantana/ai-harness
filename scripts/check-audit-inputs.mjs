#!/usr/bin/env node
/**
 * check-audit-inputs.mjs — as ENTRADAS reais do laudo.
 *
 * Estes testes existem por causa de uma revisão que encontrou o defeito mais
 * grave do projeto: o laudo decidia `pass` quando o id do CT **aparecia no
 * texto** — bastava citar "CT-001". E os achados nunca eram preenchidos, então
 * "Problemas encontrados" dizia "nenhum" sempre.
 *
 * Cada correção virou uma garantia:
 *   A. resultado por CT vem de `resultado-ct.json`, com evidência;
 *   B. achados vêm de `achados.json` + do que a medição produz;
 *   C. critério do card sem CT no plano é pendência;
 *   D. mapa de impacto é pré-requisito quando o alvo exige.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { readCaseResults, resultFor, orphanResults, writeCaseResults, summarizeResults } = await import(
  path.join(RAIZ, 'dist', 'audit', 'CaseResults.js')
);
const { readFindings, findingsFromMeasurements, mergeFindings } = await import(
  path.join(RAIZ, 'dist', 'audit', 'FindingsFile.js')
);
const { readCard, checkCardCoverage, normalizeRequirement } = await import(
  path.join(RAIZ, 'dist', 'audit', 'CardCoverage.js')
);
const { evaluateGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const dir = mkdtempSync(path.join(tmpdir(), 'harness-inputs-'));

// ── A. resultado por CT ────────────────────────────────────────────────────
const semArquivo = readCaseResults(dir);
ok('A: sem resultado-ct.json => não encontrado', semArquivo.found === false);
ok('A: sem arquivo avisa', semArquivo.warnings.length > 0);
ok('A: CT sem arquivo => INCONCLUSIVO (nunca presumido pass)', resultFor('CT-001', semArquivo).status === 'inconclusivo');

writeFileSync(
  path.join(dir, 'resultado-ct.json'),
  JSON.stringify([
    { ct: 'CT-001', status: 'pass', evidence: 'e2e.log:42' },
    { ct: 'CT-002', status: 'fail', evidence: 'AssertionError' },
    { ct: 'CT-003', status: 'pass' }, // sem evidência!
    { ct: 'CT-004', status: 'inventado' },
    { status: 'pass' },
  ]),
);
const lido = readCaseResults(dir);
ok('A: lê o arquivo', lido.found === true);
ok('A: pass com evidência é pass', resultFor('CT-001', lido).status === 'pass');
ok('A: fail é fail', resultFor('CT-002', lido).status === 'fail');
ok('A: pass SEM evidência é rebaixado', resultFor('CT-003', lido).status === 'inconclusivo', JSON.stringify(resultFor('CT-003', lido)));
ok('A: status inválido vira inconclusivo', resultFor('CT-004', lido).status === 'inconclusivo');
ok('A: entrada sem ct é ignorada com aviso', lido.warnings.some((w) => w.includes('sem "ct"')));
ok('A: CT inexistente no arquivo é inconclusivo', resultFor('CT-999', lido).status === 'inconclusivo');
ok('A: resumo conta os status', /pass 1/.test(summarizeResults(lido)), summarizeResults(lido));

// `pass` com RESSALVA (instrumentação/mock) não é pass (missão §6, HU 70154).
const dirRessalva = mkdtempSync(path.join(tmpdir(), 'harness-ressalva-'));
writeFileSync(
  path.join(dirRessalva, 'resultado-ct.json'),
  JSON.stringify([
    { ct: 'CT-001', status: 'pass', evidence: 'ct-001.png', note: '⚠️ comprovado-com-instrumentação (Gemini mockado)' },
    { ct: 'CT-002', status: 'pass', evidence: 'ct-002.png', note: 'edição real no TipTap' },
  ]),
);
const comRessalva = readCaseResults(dirRessalva);
ok('A: pass com ressalva é REBAIXADO para inconclusivo', resultFor('CT-001', comRessalva).status === 'inconclusivo', resultFor('CT-001', comRessalva).status);
// Aceite explícito da usuária (Improvement 73700): `pass` com ressalva continua `pass` só com
// `acceptance` completo (quem, data ISO e a frase literal). Sem os três, continua rebaixado.
const dirAceite = mkdtempSync(path.join(tmpdir(), 'harness-aceite-'));
writeFileSync(
  path.join(dirAceite, 'resultado-ct.json'),
  JSON.stringify([
    { ct: 'CT-010', status: 'pass', evidence: 'ct-010.png', note: 'prova com instrumentação', acceptance: { by: 'usuaria@empresa', date: '2026-12-28', quote: 'Eu aceito' } },
    { ct: 'CT-011', status: 'pass', evidence: 'ct-011.png', note: 'prova com instrumentação', acceptance: { by: 'usuaria@empresa', date: '2026-12-28' } },
    { ct: 'CT-012', status: 'pass', evidence: 'ct-012.png', note: 'prova com instrumentação', acceptance: { by: 'usuaria@empresa', date: 'ontem', quote: 'ok' } },
  ]),
);
const aceite = readCaseResults(dirAceite);
ok('A3: ressalva com aceite completo continua pass', resultFor('CT-010', aceite).status === 'pass', resultFor('CT-010', aceite).status);
ok('A3: o aceite aparece na nota do caso', /aceito por usuaria@empresa em 2026-12-28/.test(resultFor('CT-010', aceite).note ?? ''), resultFor('CT-010', aceite).note);
ok('A3: o aceite aparece nos avisos', aceite.warnings.some((w) => /CT-010.*aceito/.test(w)), JSON.stringify(aceite.warnings));
ok('A3 mutação: aceite sem a frase literal continua rebaixado', resultFor('CT-011', aceite).status === 'inconclusivo');
ok('A3 mutação: aceite com data inválida continua rebaixado', resultFor('CT-012', aceite).status === 'inconclusivo');
const { ressalvaNaNota } = await import(path.join(RAIZ, 'dist', 'audit', 'CaseResults.js'));
ok('A2: "sem instrumentação" não é ressalva (negação declarada)', ressalvaNaNota('Reteste sem instrumentação: Voltar do navegador') === false);
ok('A2: "nenhum mock" não é ressalva', ressalvaNaNota('nenhum mock, banco real') === false);
ok('A2 mutação: instrumentação afirmada continua ressalva', ressalvaNaNota('provado com instrumentação I-1') === true);
ok('A2 mutação: negação de uma não esconde outra ressalva', ressalvaNaNota('sem instrumentação, mas ⚠️ não verificado no escuro') === true);
ok('A: pass sem ressalva continua pass', resultFor('CT-002', comRessalva).status === 'pass');
rmSync(dirRessalva, { recursive: true, force: true });

ok(
  'A: resultado órfão (CT fora do plano) é detectado',
  orphanResults(['CT-001'], lido).includes('CT-002'),
  JSON.stringify(orphanResults(['CT-001'], lido)),
);

// JSON inválido não derruba
writeFileSync(path.join(dir, 'resultado-ct.json'), '{quebrado');
ok('A: JSON inválido não lança', readCaseResults(dir).found === false);

// aceita o formato das sondas (`{results: [...]}`)
writeFileSync(path.join(dir, 'resultado-ct.json'), JSON.stringify({ results: [{ ct: 'CT-001', status: 'pass', evidence: 'x.log:1' }] }));
ok('A: aceita formato {results:[...]}', readCaseResults(dir).byCase.size === 1);

// writeCaseResults grava e relê
const gravado = writeCaseResults(dir, [{ ct: 'CT-007', status: 'pass', evidence: 'y.log:2' }]);
ok('A: writeCaseResults grava', gravado.endsWith('resultado-ct.json'));
ok('A: ida e volta', resultFor('CT-007', readCaseResults(dir)).status === 'pass');

// ── B. achados ─────────────────────────────────────────────────────────────
rmSync(path.join(dir, 'achados.json'), { force: true });
ok('B: sem achados.json => não encontrado', readFindings(dir).found === false);

writeFileSync(
  path.join(dir, 'achados.json'),
  JSON.stringify([
    { title: 'Esc não reabre painel', where: 'Handler.vue:10', origin: 'produto', priority: 'P2', rule: 'AC11' },
    { title: 'teste com P0 declarado', where: 'spec.ts', origin: 'teste', priority: 'P0' },
    { title: 'massa ausente', where: 'sin_teste', origin: 'dado', priority: 'P1' },
    { title: 'sem where' },
    { where: 'x' },
  ]),
);
const achados = readFindings(dir);
ok('B: lê 3 achados válidos (2 inválidos descartados)', achados.findings.length === 3, String(achados.findings.length));
ok('B: P2 permanece P2', achados.findings[0]?.priority === 'P2');
ok('B: teste com P0 é rebaixado para P3', achados.findings[1]?.priority === 'P3', achados.findings[1]?.priority);
ok('B: dado com P1 vira n/a', achados.findings[2]?.priority === 'n/a', achados.findings[2]?.priority);
ok('B: achado sem where é descartado com aviso', achados.warnings.some((w) => w.includes('sem "where"')));

// achados derivados da medição
const medidos = findingsFromMeasurements({
  pixelGaps: [{ kind: 'theme-mismatch', subject: 'x.png', detail: 'nome diz escuro', measured: 'lum 246' }],
  matrixGaps: [{ kind: 'width-missing', subject: '1366px', detail: 'sem 1366' }],
});
ok('B: pixel gap vira achado P2', medidos.some((f) => f.priority === 'P2' && f.rule?.includes('theme-mismatch')));
ok('B: matriz gap vira achado de origem teste', medidos.some((f) => f.origin === 'teste'));
ok('B: merge não duplica', mergeFindings(medidos, medidos).length === medidos.length);
ok('B: merge soma fontes distintas', mergeFindings(achados.findings, medidos).length === 3 + medidos.length);

// ── C. cobertura do card ───────────────────────────────────────────────────
rmSync(path.join(dir, 'card.json'), { force: true });
ok('C: sem card.json => não conferido', readCard(dir).found === false);

writeFileSync(
  path.join(dir, 'card.json'),
  JSON.stringify({
    workItemId: '61321',
    criteria: [
      { id: 'AC-1', text: 'trocar subfunção: funções sem skeleton' },
      { id: 'AC-2', text: 'subfunções sem skeleton' },
      { id: 'AC-3', text: 'só padrões e capacidades carregam' },
      { criterion: 'CA-4', text: 'aceita a chave alternativa "criterion"' },
      { text: 'sem id' },
    ],
  }),
);
const card = readCard(dir);
ok('C: lê os critérios do card', card.criteria.length === 4, String(card.criteria.length));
ok('C: aceita "criterion" como id', card.criteria.some((c) => c.id === 'CA-4'));
ok('C: critério sem id é descartado com aviso', card.warnings.some((w) => w.includes('sem "id"')));

const planoFake = {
  cases: [
    { id: 'CT-001', title: 'a', requirements: ['AC-1'], type: 'ui', rawType: 'UI', themes: [] },
    { id: 'CT-002', title: 'b', requirements: ['AC2'], type: 'ui', rawType: 'UI', themes: [] }, // sem hífen
    { id: 'CT-003', title: 'c', requirements: ['R9'], type: 'api', rawType: 'API', themes: [] }, // inventado
  ],
  sections: [],
  impactAreas: ['/capacity-list'], // o plano real sempre declara área; sem isso o portão reprova por outro motivo
  errors: [],
  warnings: [],
};

const cov = checkCardCoverage(planoFake, card);
ok('C: normaliza AC2 == AC-2', normalizeRequirement('AC2') === normalizeRequirement('AC-2'));
ok('C: 2 critérios cobertos', cov.covered.length === 2, JSON.stringify(cov.covered));
ok('C: 2 critérios sem CT (gaps)', cov.gaps.length === 2, JSON.stringify(cov.gaps.map((g) => g.criterion)));
ok('C: gap cita o texto do critério', cov.gaps.some((g) => g.detail.includes('só padrões')), JSON.stringify(cov.gaps));
ok('C: requisito inventado (R9) é sinalizado', cov.invented.some((i) => i.requirement === 'R9'));
ok('C: sem plano não gera gap falso', checkCardCoverage(null, card).gaps.length === 0);

// ── D. impacto obrigatório + integração no portão ─────────────────────────
const baseGate = {
  plan: planoFake,
  laudo: '## Decisão\n## Resultado por requisito\n## Limitações\n/capacity-list\n',
  matrix: { totalCaptures: 0, inspected: 0, gaps: [], warnings: [], attributions: [] },
  reportedCases: ['CT-001', 'CT-002', 'CT-003'],
  requiredSections: [],
  executed: true,
  uiCases: [],
  waived: [],
};

const semCard = evaluateGate(baseGate);
ok('D: sem cardGaps o portão não inventa pendência de card', !semCard.gaps.some((g) => g.kind === 'card'));

const comCard = evaluateGate({
  ...baseGate,
  cardGaps: [{ criterion: 'AC-3', detail: 'critério do card sem CT no plano' }],
});
ok('D: cardGap vira pendência do portão', comCard.gaps.some((g) => g.kind === 'card' && g.subject === 'AC-3'), JSON.stringify(comCard.gaps));

const impactObrigatorio = evaluateGate({ ...baseGate, impactRequired: true, impactGenerated: false });
ok(
  'D: impacto exigido e ausente reprova',
  impactObrigatorio.gaps.some((g) => g.kind === 'impact' && g.subject === 'impacto.md'),
  JSON.stringify(impactObrigatorio.gaps),
);

const impactPresente = evaluateGate({ ...baseGate, impactRequired: true, impactGenerated: true });
ok('D: impacto exigido e presente não reprova', !impactPresente.gaps.some((g) => g.kind === 'impact'));

const impactOpcional = evaluateGate({ ...baseGate, impactRequired: false, impactGenerated: false });
ok('D: impacto opcional não bloqueia', !impactOpcional.gaps.some((g) => g.kind === 'impact'));

const waiverCard = evaluateGate({
  ...baseGate,
  cardGaps: [{ criterion: 'AC-3', detail: 'x' }],
  waivered: [],
  waived: [{ item: 'AC-3', reason: 'critério coberto por outra HU já entregue' }],
});
ok('D: cardGap pode ser dispensado com motivo', !waiverCard.gaps.some((g) => g.kind === 'card'));

rmSync(dir, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-inputs: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-inputs: tudo ok');

