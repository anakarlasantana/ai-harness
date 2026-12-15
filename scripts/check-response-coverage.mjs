#!/usr/bin/env node
/**
 * check-response-coverage.mjs — o contrato aceita `responseFamilies` e o
 * sensor de cobertura de respostas reprova plano só-base.
 *
 * Fundamento (rework 72439 / HU 70154): o portão de caminho feliz/triste mede
 * EXISTÊNCIA de 1 feliz + 1 triste + 6 categorias fixas. Ele não mede as
 * OPÇÕES de resposta do fluxo (partição de equivalência + valor limite +
 * combinações). O plano da 70154 passou no portão e o rework achou 5 classes
 * de entrada que nunca viraram CT.
 *
 * Este check: (1) confirma que o contrato (`AuditContract`) aceita o campo
 * `responseFamilies` (default vazio não quebra contrato legado); (2) roda as
 * mutações negativas do sensor do alvo (`scripts/check-response-coverage.mjs
 * --self-test`), se o alvo o tiver.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTEXT = path.join(RAIZ, '.harness', 'context.json');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. o contrato aceita responseFamilies (default vazio) ──────────────────
const contratoMod = await import(path.join(RAIZ, 'dist', 'audit', 'AuditContract.js'));
const schemaPlan = contratoMod.PlanRuleSchema?.shape?.responseFamilies;
ok('AuditContract expõe plan.responseFamilies', Boolean(schemaPlan));
if (schemaPlan) {
  const parsed = schemaPlan.parse(undefined);
  ok('responseFamilies default é objeto vazio', JSON.stringify(parsed) === '{}');
  const parsed2 = schemaPlan.parse({
    'x': { detect: 'foo/bar', variants: ['base', 'v1'] },
  });
  ok(
    'responseFamilies aceita família com detect+variants',
    parsed2?.x?.variants?.length === 2,
  );
}

// ── 2. o sensor do alvo (IN) reprova plano só-base ────────────────────────
// o alvo vem de HARNESS_TARGET (ou do workspaceRoot em .harness/context.json,
// se existir). Sem alvo, o check roda só a parte do contrato.
let alvo = process.env.HARNESS_TARGET ?? null;
if (!alvo && existsSync(CONTEXT)) {
  try {
    const raw = (await import('node:fs')).readFileSync(CONTEXT, 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s+\/\/[^"\n]*$/gm, '');
    alvo = JSON.parse(raw).workspaceRoot ?? path.dirname(path.dirname(CONTEXT));
  } catch {
    alvo = path.dirname(path.dirname(CONTEXT));
  }
}
const scriptAlvo = alvo ? path.join(alvo, 'scripts', 'check-response-coverage.mjs') : null;
if (scriptAlvo && existsSync(scriptAlvo)) {
  let saida = '';
  let falhou = false;
  try {
    saida = execFileSync(process.execPath, [scriptAlvo, '--self-test'], { encoding: 'utf8' });
  } catch (e) {
    falhou = true;
    saida = String(e.stdout ?? '') + String(e.stderr ?? '');
  }
  ok('sensor do alvo --self-test passa', !falhou, saida.trim().split('\n').slice(-1)[0]);
  ok(
    'sensor reprova plano só-base (mutação negativa)',
    /plano só-base reprova/.test(saida) && /ok/.test(saida),
  );
} else {
  console.log('  skip sensor do alvo ausente (scripts/check-response-coverage.mjs)');
}

// ── 3. parser lê a coluna Resposta e o módulo ResponseCoverage mede ────────
const parserMod = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));
const rcMod = await import(path.join(RAIZ, 'dist', 'audit', 'ResponseCoverage.js'));
const gateMod = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const planoMd = `## 5. Casos de teste

| ID | Caso | Tipo | Caminho | Resposta | Requisito |
| :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | base | API | feliz | base | CA-1 |
| CT-002 | multiplicação | API | feliz | operador-aritmetico | CA-1 |
`;
const planoParsed = parserMod.parseTestPlan(planoMd);
ok('parser lê a coluna Resposta', planoParsed.cases[1]?.resposta === 'operador-aritmetico', String(planoParsed.cases[1]?.resposta));

const fam = { m: { detect: 'helpers/x', variants: ['base', 'operador-aritmetico', 'inicial-nome'] } };
const rc = rcMod.evaluateResponseCoverage(planoParsed, { families: fam, diff: ['src/helpers/x.ts'] });
ok('ResponseCoverage: 1 variante faltante (inicial-nome)', rc.gaps.length === 1 && rc.gaps[0].subject === 'resposta:inicial-nome', JSON.stringify(rc.gaps.map((g) => g.subject)));
ok('ResponseCoverage: família ativa listada', rc.activeFamilies.includes('m'));

// sem diff → nenhuma família ativa, nenhuma lacuna
const rc2 = rcMod.evaluateResponseCoverage(planoParsed, { families: fam, diff: [] });
ok('ResponseCoverage: sem diff não reprova', rc2.gaps.length === 0);

// detect em lista: qualquer arquivo do fluxo ativa a família (não só o conversor)
const famLista = { m: { detect: ['helpers/markdown-to-rich-text-html', 'committee-school-field-text.service'], variants: ['base', 'inicial-nome'] } };
const rcLista = rcMod.evaluateResponseCoverage(planoParsed, { families: famLista, diff: ['src/domain/x/committee-school-field-text.service.ts'] });
ok('ResponseCoverage: detect em lista ativa pelo serviço do fluxo', rcLista.gaps.length === 1 && rcLista.gaps[0].subject === 'resposta:inicial-nome', JSON.stringify(rcLista.gaps.map((g) => g.subject)));
const rcLista2 = rcMod.evaluateResponseCoverage(planoParsed, { families: famLista, diff: ['src/helpers/markdown-to-rich-text-html.ts'] });
ok('ResponseCoverage: detect em lista ativa pelo conversor', rcLista2.gaps.length === 1);

// gate: responseGaps viram pendência [response]
const gateReport = gateMod.evaluateGate({
  plan: planoParsed,
  laudo: '## Decisão\napproved',
  matrix: { totalCaptures: 0, inspected: 0, gaps: [] },
  reportedCases: ['CT-001', 'CT-002'],
  requiredSections: [],
  executed: true,
  uiCases: [],
  waived: [],
  responseGaps: rc.gaps,
});
ok(
  'gate expõe a pendência kind=response',
  gateReport.gaps.some((g) => g.kind === 'response' && g.subject === 'resposta:inicial-nome'),
  JSON.stringify(gateReport.gaps.map((g) => `${g.kind}:${g.subject}`)),
);

if (falhas.length > 0) {
  console.error(`\ncheck-response-coverage (harness): ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-response-coverage (harness): tudo ok');
