#!/usr/bin/env node
/**
 * check-plan-path.mjs — plano só-feliz tem de REPROVAR.
 *
 * Fundamento (ADR 0001): o defeito que chega ao cliente mora no caminho triste.
 * Um sensor que aprova plano só-feliz não é sensor. Este check mede o
 * `PathCoverage` contra três artefatos reais, não contra fixture inventada:
 *
 *   1. o plano real da HU 59076 (`pacote-qa-59076`) — legado, sem coluna:
 *      NÃO pode reprovar (retrocompatibilidade), mas avisa e não mede;
 *   2. um plano só-feliz escrito aqui — DEVE reprovar em triste e categorias;
 *   3. um plano com a coluna mas sem permissão negada — DEVE reprovar só nela.
 *
 * Caminho do fixture real pode ser trocado por HARNESS_PLAN_FIXTURE.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseTestPlan, normalizeCasePath } = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));
const { evaluatePathCoverage, criteriaFromRequirement, summarizePathCoverage } = await import(
  path.join(RAIZ, 'dist', 'audit', 'PathCoverage.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── partes puras ────────────────────────────────────────────────────────────
ok('caminho "feliz"', normalizeCasePath('feliz') === 'feliz');
ok('caminho "Triste"', normalizeCasePath('Triste') === 'triste');
ok('caminho "UI/Negativo" é triste', normalizeCasePath('UI/Negativo') === 'triste');
ok('caminho "Regressão"', normalizeCasePath('Regressão') === 'regressao');
ok('caminho vazio é indefinido', normalizeCasePath('') === undefined);
ok('caminho desconhecido é indefinido', normalizeCasePath('talvez') === undefined);

ok(
  'criteriaFromRequirement lê CA com —',
  JSON.stringify(criteriaFromRequirement('- **CA-1** — texto\n- **CA-2** — outro')) === '["CA-1","CA-2"]',
  JSON.stringify(criteriaFromRequirement('- **CA-1** — texto\n- **CA-2** — outro')),
);

const tabela = (linhas) =>
  ['| ID | Caso | Tipo | Caminho | Requisito | Perfil |', '| :--- | :--- | :--- | :--- | :--- | :--- |', ...linhas].join('\n');

// ── 1. plano legado real (59076): não pode reprovar ─────────────────────────
const PLANO_REAL =
  process.env.HARNESS_PLAN_FIXTURE ?? '/home/sn-387116/Downloads/pacote-qa-59076/documentos/plano-de-testes.md';

if (!existsSync(PLANO_REAL)) {
  console.log(`  skip fixture real ausente (${PLANO_REAL})`);
} else {
  const plano = parseTestPlan(readFileSync(PLANO_REAL, 'utf8'));
  const cob = evaluatePathCoverage(plano, { requirePathCoverage: true, requiredSadPaths: ['permissao'] });

  ok('59076: parser continua achando 25 casos', plano.cases.length === 25, String(plano.cases.length));
  ok('59076: parser NÃO inventa caminho', plano.cases.every((c) => c.path === undefined));
  ok('59076: parser avisa (não erra) sobre a coluna ausente', plano.errors.length === 0 && plano.warnings.some((w) => /Caminho/.test(w)));
  ok('59076: cobertura NÃO reprova plano legado', cob.gaps.length === 0, JSON.stringify(cob.gaps));
  ok('59076: resumo diz "não medida" e não "ok"', /não medida/.test(summarizePathCoverage(cob)), summarizePathCoverage(cob));
}

// ── 2. plano só-feliz: DEVE reprovar ───────────────────────────────────────
const soFeliz = tabela([
  '| CT-001 | lista carrega | API | feliz | R1 | admin |',
  '| CT-002 | tela abre | UI | feliz | R2 | admin |',
]);
const r2 = evaluatePathCoverage(parseTestPlan(soFeliz), {
  requirePathCoverage: true,
  requiredSadPaths: ['permissao', 'dado-invalido'],
});
ok('só-feliz reprova: existe lacuna', r2.gaps.length > 0);
ok(
  'só-feliz reprova em caminho:triste',
  r2.gaps.some((g) => g.subject === 'caminho:triste'),
  JSON.stringify(r2.gaps.map((g) => g.subject)),
);

// ── 3. triste sem permissão negada: DEVE reprovar só nela ──────────────────
const semPermissao = tabela([
  '| CT-001 | lista carrega | API | feliz | R1 | admin |',
  '| CT-002 | dado inválido devolve 400 | API | triste | R1 | admin |',
]);
const r3 = evaluatePathCoverage(parseTestPlan(semPermissao), {
  requirePathCoverage: true,
  requiredSadPaths: ['permissao', 'dado-invalido'],
});
ok(
  'reprova só a categoria faltante (permissao)',
  r3.gaps.length === 1 && r3.gaps[0]?.subject === 'caminho:permissao',
  JSON.stringify(r3.gaps.map((g) => g.subject)),
);

// ── 4. plano completo: NÃO reprova ─────────────────────────────────────────
const completo = tabela([
  '| CT-001 | lista carrega | API | feliz | R1 | admin |',
  '| CT-002 | sem permissão recebe 403 | API/Permissão | triste | R1 | leitor |',
  '| CT-003 | erro 500 mostra mensagem genérica | UI/Negativo | triste | R1 | admin |',
]);
const r4 = evaluatePathCoverage(parseTestPlan(completo), {
  requirePathCoverage: true,
  requiredSadPaths: ['permissao', 'erro-api'],
  criteria: ['R1'],
});
ok('plano completo não reprova', r4.gaps.length === 0, JSON.stringify(r4.gaps));

// ── 5. critério sem caso feliz reprova ─────────────────────────────────────
const semCriterio = tabela(['| CT-001 | sem permissão | API | triste | R2 | leitor |']);
const r5 = evaluatePathCoverage(parseTestPlan(semCriterio), {
  requirePathCoverage: true,
  requiredSadPaths: ['permissao'],
  criteria: ['R1', 'R2'],
});
ok(
  'critério sem caminho feliz reprova',
  r5.gaps.some((g) => g.subject === 'caminho:R1'),
  JSON.stringify(r5.gaps.map((g) => g.subject)),
);

// ── 6. requirePathCoverage=false preserva o comportamento antigo ───────────
const r6 = evaluatePathCoverage(parseTestPlan(soFeliz), { requirePathCoverage: false });
ok('sem exigência declarada, só-feliz não reprova (default do contrato)', r6.gaps.length === 0);

if (falhas.length > 0) {
  console.error(`\ncheck-plan-path: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-plan-path: tudo ok');
