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
// Regra 19 do alvo (/IN): premissas (PR-n), objetivos da história (HS-n) e mensagens (MS-n) são requisitos.
// Sem isto o portão acusava "critério do card sem CT" para todo PR/HS citado no plano (Improvement 73700).
ok(
  'extractRequirements lê PR, HS e MS (premissa, história, mensagem)',
  ['PR-1', 'PR-14', 'HS-7', 'MS-2'].every((id) => extractRequirements('PR-1, PR-14, HS-7, MS2').includes(id)),
  JSON.stringify(extractRequirements('PR-1, PR-14, HS-7, MS2')),
);
ok(
  'extractRequirements expande faixa de PR',
  ['PR-2', 'PR-3', 'PR-4'].every((id) => extractRequirements('PR-2 a PR-4').includes(id)),
  JSON.stringify(extractRequirements('PR-2 a PR-4')),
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
ok('mapColumns exige ID', mapColumns(['Caso', 'Requisito']) === null);
ok(
  'mapColumns aceita tabela sem Tipo (formato do plano do time)',
  (() => {
    const m = mapColumns(['CT', 'CA', 'Perfil', 'Passos', 'Resultado esperado']);
    return m !== null && m.id === 0 && m.requirements === 1 && m.profile === 2 && m.type === -1;
  })(),
);
ok(
  'mapColumns lê id no cabeçalho "CT"',
  mapColumns(['CT', 'Tipo'])?.id === 0,
  JSON.stringify(mapColumns(['CT', 'Tipo'])),
);
ok(
  'mapColumns não confunde "Caminho" com id',
  (() => {
    const m = mapColumns(['ID', 'Tipo', 'Caminho']);
    return m !== null && m.id === 0 && m.path === 2;
  })(),
);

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

// ── segundo fixture real: plano por fase (`CT-A1`…), sem coluna Tipo ────────
const PLANO_FASES =
  process.env.HARNESS_PLAN_FIXTURE_FASES ??
  '/home/sn-387116/Documents/IN/spec/71354-editar-capacidade-em-curso-sem-perfil/plano-de-teste.md';

if (!existsSync(PLANO_FASES)) {
  console.log(`  skip fixture por fase ausente (${PLANO_FASES})`);
} else {
  const fases = parseTestPlan(readFileSync(PLANO_FASES, 'utf8'), String.raw`CT-(?:[A-Z])?\d{1,3}`);

  ok('plano por fase: sem erro de formato', fases.errors.length === 0, JSON.stringify(fases.errors));
  ok('plano por fase: lê os casos (CT-A1…CT-B12)', fases.cases.length >= 16, String(fases.cases.length));
  ok('plano por fase: primeiro caso é CT-A1', fases.cases[0]?.id === 'CT-A1', fases.cases[0]?.id);
  ok(
    'plano por fase: infere tipo sem coluna Tipo',
    fases.cases.some((c) => c.type === 'ui' || c.type === 'api'),
    JSON.stringify([...new Set(fases.cases.map((c) => c.type))]),
  );
  ok('plano por fase: não inventa caminho quando a coluna falta', fases.cases.every((c) => c.path === undefined) || fases.hasPathColumn);
  ok('plano por fase: reconhece a coluna Caminho quando existe', fases.hasPathColumn === true || fases.warnings.some((w) => /Caminho/.test(w)));
}

if (falhas.length > 0) {
  console.error(`\ncheck-audit-plan: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-plan: tudo ok');
