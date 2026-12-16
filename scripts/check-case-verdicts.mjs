#!/usr/bin/env node

/**
 * Check de buildCaseVerdicts → garante que a cobertura indireta do executor
 * não seja perdida na composição.
 */

import { coerceCaseVerdict } from '../dist/audit/FindingClassifier.js';
import { buildCaseVerdicts } from '../dist/audit/CaseVerdicts.js';

function ok(nome, condicao, detalhe = '') {
  if (!condicao) {
    console.error(`❌ ${nome}: ${detalhe}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${nome}`);
  }
}

// Mock simples para os tipos
const mockPlanCase = (id) => ({ id, title: '', description: '', type: 'api' });
const mockCaseResult = (id, status, note) => ({
  status,
  note,
  evidence: '',
  startedAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
});
const mockFinding = (priority, where) => ({
  title: 'Achado',
  description: '',
  priority,
  where: [where],
  kind: 'code',
});

console.log('🔍 check-case-verdicts');

// ── Teste 1: inconclusivo COM note e sem achado → nenhuma nota com "dívida" ──
const casos1 = [mockPlanCase('CT-001')];
const resultados1 = new Map([['CT-001', mockCaseResult('CT-001', 'inconclusivo', 'coberta por e2e schoolCoursePlanAi.spec.ts')]]);
const achados1 = [];

const veredictos1 = buildCaseVerdicts(casos1, resultados1, achados1);
const v1 = veredictos1[0];
ok(
  'inconclusivo com note NÃO gera nota de dívida',
  !v1.notes.some((n) => /dívida/.test(n)),
  JSON.stringify(v1.notes),
);

// ── Teste 2: inconclusivo SEM note → nota com "dívida" ──
const casos2 = [mockPlanCase('CT-002')];
const resultados2 = new Map([['CT-002', mockCaseResult('CT-002', 'inconclusivo', undefined)]]);
const achados2 = [];

const veredictos2 = buildCaseVerdicts(casos2, resultados2, achados2);
const v2 = veredictos2[0];
ok(
  'inconclusivo sem note gera nota de dívida',
  v2.notes.some((n) => /dívida/.test(n)),
  JSON.stringify(v2.notes),
);

// ── Teste 3: inconclusivo com note E achado P1 ligado ao CT → finalResult === 'fail' ──
const casos3 = [mockPlanCase('CT-003')];
const resultados3 = new Map([['CT-003', mockCaseResult('CT-003', 'inconclusivo', 'coberta por e2e')]]);
const achados3 = [mockFinding('P1', 'CT-003')];

const veredictos3 = buildCaseVerdicts(casos3, resultados3, achados3);
const v3 = veredictos3[0];
ok(
  'inconclusivo com note e P1 ligado => fail',
  v3.finalResult === 'fail',
  `finalResult=${v3.finalResult}, notes=${JSON.stringify(v3.notes)}`,
);

// ── Teste 4: pass sem achado → finalResult === 'pass', sem notas ──
const casos4 = [mockPlanCase('CT-004')];
const resultados4 = new Map([['CT-004', mockCaseResult('CT-004', 'pass', undefined)]]);
const achados4 = [];

const veredictos4 = buildCaseVerdicts(casos4, resultados4, achados4);
const v4 = veredictos4[0];
ok(
  'pass sem achado => pass sem notas',
  v4.finalResult === 'pass' && v4.notes.length === 0,
  `finalResult=${v4.finalResult}, notes=${JSON.stringify(v4.notes)}`,
);

// ── Teste 5: pass com achado P1 → finalResult === 'fail' ──
const casos5 = [mockPlanCase('CT-005')];
const resultados5 = new Map([['CT-005', mockCaseResult('CT-005', 'pass', undefined)]]);
const achados5 = [mockFinding('P1', 'CT-005')];

const veredictos5 = buildCaseVerdicts(casos5, resultados5, achados5);
const v5 = veredictos5[0];
ok(
  'pass com P1 ligado => fail',
  v5.finalResult === 'fail',
  `finalResult=${v5.finalResult}`,
);

// ── Teste 6: a composição em audit-commands.ts usa a passagem única ─────────
// (a condição antiga `v.notes.length > 0 && !v.notes[0]?.includes('dívida')`
//  descartava a nota do executor — guarda contra a regressão).
import { readFileSync } from 'node:fs';
const fonteAuditCommands = readFileSync('src/cli/audit-commands.ts', 'utf8');
ok(
  'audit-commands usa buildCaseVerdicts',
  fonteAuditCommands.includes('buildCaseVerdicts('),
  'import/chamada ausente',
);
ok(
  'audit-commands não tem a condição antiga que descartava o note',
  !fonteAuditCommands.includes("v.notes.length > 0 && !v.notes[0]?.includes('dívida')"),
  'composição em duas passagens voltou',
);

console.log(`\n${process.exitCode === 1 ? '❌ Algum check falhou' : '✅ Todos os checks passaram'}`);
