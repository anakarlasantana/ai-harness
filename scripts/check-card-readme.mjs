#!/usr/bin/env node
/**
 * check-card-readme.mjs — o guia da auditoria e os campos do card (ADR 0004).
 *
 * DEFEITO QUE ORIGINOU: a auditoria só era legível por quem a escreveu, e o card
 * era preenchido à mão — sem os campos do formato do time
 * (`.kiro/steering/preencher-subtask-qa.md`) e sem anexar as evidências.
 *
 * Prova: README com as 8 seções · os 3 campos nos nomes exatos · passos citando
 * CT e caminho · capturas como anexo · um payload só · custo por fase.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { renderAuditReadme } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditReadme.js'));
const { renderCardPayload, renderSteps, renderEvidencias, CARD_FIELDS } = await import(
  path.join(RAIZ, 'dist', 'audit', 'CardFields.js')
);
const { parseTestPlan } = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));
const { writeAuditCost } = await import(path.join(RAIZ, 'dist', 'core', 'CostReport.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const plano = parseTestPlan(
  [
    '| ID | Caso | Tipo | Caminho | Requisito | Perfil |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
    '| CT-001 | lista carrega | API | feliz | AC-1 | admin |',
    '| CT-002 | sem permissão recebe 403 | API/Permissão | triste | AC-2 | leitor |',
  ].join('\n'),
);

const cobertura = { feliz: ['CT-001'], triste: ['CT-002'], regressao: [], semCaminho: [], categorias: [], gaps: [], warnings: [], hasPathColumn: true };

const entrada = {
  id: '999',
  title: 'Demanda de teste',
  plan: plano,
  pathCoverage: cobertura,
  results: [
    { id: 'CT-001', result: 'pass', evidence: 'exec-1.log:10' },
    { id: 'CT-002', result: 'fail', evidence: 'AssertionError: esperado 403' },
  ],
  files: ['src/x.ts', 'src/y.ts'],
  repos: [{ repo: 'repo-a', branch: 'feature/999', commits: ['abc1234'] }],
  captures: ['ct-001-lista-claro.png', 'ct-002-403-claro.png'],
  environment: 'https://app.local',
  profiles: ['Super Admin', 'Leitor'],
  gaps: ['CT-002: 403 não ocorreu'],
  dataNeeds: ['seed de capacidade'],
  dependencies: [{ id: '998', title: 'Task pai' }],
};

// ── 1. README com as 8 seções ──────────────────────────────────────────────
const readme = renderAuditReadme({
  id: '999',
  title: 'Demanda de teste',
  auditDir: '/tmp/x',
  plan: plano,
  pathCoverage: cobertura,
  matrix: { totalCaptures: 2, inspected: 2, gaps: [], warnings: [], attributions: [] },
  rounds: {
    id: '999',
    rounds: [{ index: 1, at: '2026-12-10T10:00:00Z', decision: 'changes_required', gaps: ['CT-002'], findings: [], cases: [] }],
  },
  decision: 'changes_required',
  gaps: ['CT-002: 403 não ocorreu'],
  files: [],
  cost: {
    total: 1.25,
    fases: { spec: { entradas: 1, total: 1 }, implementacao: { entradas: 1, total: 0.25 }, auditoria: { entradas: 0, total: 0 } },
  },
  manual: 'Subir o ambiente com `docker compose up`.',
});

for (const secao of [
  '## 1. O problema',
  '## 2. O que foi feito',
  '## 3. Como foi feito',
  '## 4. Resultado por critério',
  '## 5. Evidências',
  '## 6. Como testar à mão',
  '## 7. Pendências',
  '## 8. Consumo',
]) {
  ok(`README tem "${secao}"`, readme.includes(secao));
}

ok('README traz o custo medido', /Custo medido:\*\* 1\.25/.test(readme), readme.split('\n')[3]);
ok('README usa o teste manual do template', readme.includes('docker compose up'));
ok('README diz que o custo é proporção, não fatura', /proporção, não fatura/.test(readme));

// ── 2. os 3 campos do guia ────────────────────────────────────────────────
const payload = renderCardPayload(entrada);
const campos = payload.fields;

ok('campo PreRequisitos no nome exato', CARD_FIELDS.prerequisitos === 'Custom.PreRequisitos');
ok('campo Steps no nome exato', CARD_FIELDS.steps === 'Microsoft.VSTS.TCM.Steps');
ok('campo Evidencias no nome exato', CARD_FIELDS.evidencias === 'Custom.2f4ff029-8d8a-46f6-bced-3f977f43fae2');
ok('payload tem exatamente os 3 campos', Object.keys(campos).length === 3, JSON.stringify(Object.keys(campos)));
ok('payload é UM só (id + fields)', payload.id === 999);
ok('payload declara não publicado', payload._meta.publicado === false);

// ── 3. passos citam CT e caminho ──────────────────────────────────────────
const steps = renderSteps(entrada);
ok('Steps cita CT-001', steps.includes('CT-001'));
ok('Steps cita CT-002', steps.includes('CT-002'));
ok('Steps distingue caminho triste', /caminho triste/.test(steps));
ok('Steps distingue caminho feliz', /caminho feliz/.test(steps));
ok('Steps é lista ordenada', /<ol>/.test(steps) && /<\/ol>/.test(steps));
ok('Steps de API pede conferir status HTTP', /status HTTP/.test(steps));

// ── 4. anexos no campo de evidências ──────────────────────────────────────
const evid = renderEvidencias(entrada);
ok('Evidências cita as capturas', evid.includes('ct-001-lista-claro.png') && evid.includes('ct-002-403-claro.png'));
ok('Evidências usa <a href> para o anexo', /<a href="ct-001-lista-claro\.png">/.test(evid));
ok('Evidências mostra resultado X/Y', /1\/2 caso\(s\)/.test(evid), evid.split('\n')[1]);
ok('Evidências lista arquivos alterados', evid.includes('src/x.ts'));
ok('Evidências lista pendências', evid.includes('403 não ocorreu'));
ok('Pré-requisito cita o commit', campos[CARD_FIELDS.prerequisitos]?.includes('abc1234'));
ok(
  'conteúdo do card é escapado',
  renderSteps({ ...entrada, plan: parseTestPlan('| ID | Caso | Tipo |\n|--|--|--|\n| CT-001 | <script>alert(1)</script> | UI |') }).includes('&lt;script&gt;'),
);

// ── 5. custo.json por fase ────────────────────────────────────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-card-'));
writeAuditCost(ws, '999', {
  spec: [{ stage: 'spec', model: 'claude-opus-5.5', credits: 2, units: 1 }],
  implementacao: [{ stage: 'code', model: 'qwen3-coder-next', credits: 0.05, units: 4 }],
  auditoria: [],
});
const custo = JSON.parse(readFileSync(path.join(ws, 'custo.json'), 'utf8'));
ok('custo.json grava a fase spec', custo.fases.spec?.total === 2, JSON.stringify(custo.fases.spec));
ok('custo.json grava a fase implementacao', custo.fases.implementacao?.total === 0.2, JSON.stringify(custo.fases.implementacao));
ok('custo.json soma o total', custo.total === 2.2, String(custo.total));

rmSync(ws, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-card-readme: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-card-readme: tudo ok');
