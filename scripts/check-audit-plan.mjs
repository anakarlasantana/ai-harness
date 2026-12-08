#!/usr/bin/env node
/**
 * check-audit-plan.mjs — o parser do plano é medido contra o plano REAL de uma
 * auditoria que já aconteceu (o pacote de QA de uma HU), não contra fixture
 * inventada. Fixture bonita prova que o parser lê fixture bonita.
 *
 * Caminho do fixture pode ser trocado por HARNESS_PLAN_FIXTURE.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseTestPlan, normalizeCaseType, splitRow, extractRequirements, mapColumns, summarizePlan } =
  await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const PLANO_REAL =
  process.env.HARNESS_PLAN_FIXTURE ??
  '/home/sn-387116/Downloads/pacote-qa-59076/documentos/plano-de-testes.md';

// ── partes puras ────────────────────────────────────────────────────────────
ok('tipo API', normalizeCaseType('API') === 'api');
ok('tipo "UI/Negativo" é UI', normalizeCaseType('UI/Negativo') === 'ui');
ok('tipo "UI/Permissão" é UI', normalizeCaseType('UI/Permissão') === 'ui');
ok('tipo Estático', normalizeCaseType('Estático') === 'estatico');
ok('tipo desconhecido cai em outro', normalizeCaseType('manual') === 'outro');

ok('splitRow divide células', JSON.stringify(splitRow('| a | b | c |')) === '["a","b","c"]');
ok('splitRow respeita pipe escapado', JSON.stringify(splitRow('| a \\| b | c |')) === '["a | b","c"]');

ok(
  'extractRequirements lê AC e R',
  JSON.stringify(extractRequirements('R2, R10')) === '["R2","R10"]',
  JSON.stringify(extractRequirements('R2, R10')),
);
ok(
  'extractRequirements normaliza CA',
  extractRequirements('CA-1.1 e CA-2.3').includes('CA-1.1'),
  JSON.stringify(extractRequirements('CA-1.1 e CA-2.3')),
);

ok(
  'mapColumns reconhece cabeçalho em outra ordem',
  (() => {
    const m = mapColumns(['Tipo', 'ID', 'Caso', 'Requisito']);
    return m !== null && m.type === 0 && m.id === 1 && m.requirements === 3;
  })(),
);
ok('mapColumns exige ID e Tipo', mapColumns(['Caso', 'Requisito']) === null);

// ── plano real ──────────────────────────────────────────────────────────────
if (!existsSync(PLANO_REAL)) {
  console.log(`  skip fixture real ausente (${PLANO_REAL})`);
} else {
  const plano = parseTestPlan(readFileSync(PLANO_REAL, 'utf8'));

  ok('plano real: sem erro de formato', plano.errors.length === 0, JSON.stringify(plano.errors));
  ok('plano real: encontra 25 casos', plano.cases.length === 25, String(plano.cases.length));
  ok(
    'plano real: primeiro caso é CT-001',
    plano.cases[0]?.id === 'CT-001',
    plano.cases[0]?.id,
  );
  ok(
    'plano real: CT-001 cita R2/R10 como requisito',
    (plano.cases[0]?.requirements ?? []).includes('R2'),
    JSON.stringify(plano.cases[0]?.requirements),
  );
  ok(
    'plano real: reconhece os casos de UI',
    plano.cases.filter((c) => c.type === 'ui').length >= 10,
    String(plano.cases.filter((c) => c.type === 'ui').length),
  );
  ok(
    'plano real: reconhece o caso estático (CT-025)',
    plano.cases.find((c) => c.id === 'CT-025')?.type === 'estatico',
    plano.cases.find((c) => c.id === 'CT-025')?.type,
  );
  ok(
    'plano real: lê as áreas de impacto da seção 3',
    plano.impactAreas.length >= 2,
    JSON.stringify(plano.impactAreas.slice(0, 5)),
  );
  ok(
    'plano real: encontra a seção "Mapa de impacto"',
    plano.sections.some((s) => /mapa de impacto/i.test(s)),
    JSON.stringify(plano.sections.slice(0, 8)),
  );
  ok(
    'plano real: nenhum caso sem requisito',
    plano.cases.every((c) => c.requirements.length > 0),
    JSON.stringify(plano.cases.filter((c) => c.requirements.length === 0).map((c) => c.id)),
  );
  console.log(`       ${summarizePlan(plano)}`);

  // plano vazio/inválido tem de reprovar
  const vazio = parseTestPlan('# Plano\n\nsem tabela\n');
  ok('plano sem tabela registra erro', vazio.errors.length > 0);
  ok('plano sem tabela não inventa caso', vazio.cases.length === 0);

  // padrão de CT configurável por alvo
  const outro = parseTestPlan('| ID | Tipo |\n| --- | --- |\n| TC-1 | API |\n', String.raw`TC-\d+`);
  ok(
    'ctIdPattern do alvo é respeitado',
    outro.cases.length === 1 && outro.cases[0]?.id === 'TC-1',
    JSON.stringify(outro),
  );
}

if (falhas.length > 0) {
  console.error(`\ncheck-audit-plan: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-plan: tudo ok');
