#!/usr/bin/env node
/**
 * check-audit-findings.mjs — a decisão do laudo tem de ser consequência, não
 * opinião. Reproduz o cenário real que fechou uma auditoria como "aprovado com
 * restrição" com 6 casos inconclusivos.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  classifyFinding,
  coerceCaseVerdict,
  decideAudit,
  defaultPriority,
  summarizeFindings,
} = await import(path.join(RAIZ, 'dist', 'audit', 'FindingClassifier.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const regra = { blockedPriorities: ['P0', 'P1'], unverifiedBlocksApproval: true };

// ── classificação ───────────────────────────────────────────────────────────
ok('origem omitida = produto', classifyFinding({ title: 'x', where: 'a:1' }).origin === 'produto');
ok('produto sem prioridade assume P2', classifyFinding({ title: 'x', where: 'a:1' }).priority === 'P2');
ok(
  'produto sem prioridade registra o ajuste',
  classifyFinding({ title: 'x', where: 'a:1' }).adjusted.some((a) => a.includes('P2')),
);
ok('dado vira n/a', classifyFinding({ title: 'x', where: 'c', origin: 'dado' }).priority === 'n/a');
ok('dado com P1 é forçado a n/a', classifyFinding({ title: 'x', where: 'c', origin: 'dado', priority: 'P1' }).priority === 'n/a');
ok(
  'teste com P0 é rebaixado a P3',
  classifyFinding({ title: 'x', where: 's', origin: 'teste', priority: 'P0' }).priority === 'P3',
);
ok('teste P3 permanece P3', classifyFinding({ title: 'x', where: 's', origin: 'teste' }).priority === 'P3');
ok('produto P1 permanece P1', classifyFinding({ title: 'x', where: 'a', origin: 'produto', priority: 'P1' }).priority === 'P1');
ok('defaultPriority espelha a regra', defaultPriority('produto') === 'P2' && defaultPriority('ambiente') === 'P3');

// ── coerção de veredito ─────────────────────────────────────────────────────
const p1 = classifyFinding({ title: 'AC não atendido', where: 'sin.frontend/x.vue:10', priority: 'P1' });
const coerido = coerceCaseVerdict({ id: 'CT-007', result: 'inconclusivo', findings: [p1] });
ok('P1 + inconclusivo => fail', coerido.finalResult === 'fail', coerido.finalResult);
ok('coerção explica o motivo', coerido.notes.some((n) => /não se sustenta/.test(n)), JSON.stringify(coerido.notes));

const passComP0 = coerceCaseVerdict({
  id: 'CT-001',
  result: 'pass',
  findings: [classifyFinding({ title: 'regressão', where: 'x', priority: 'P0' })],
});
ok('pass com P0 => fail', passComP0.finalResult === 'fail');

const inconclusivoLimpo = coerceCaseVerdict({ id: 'CT-009', result: 'inconclusivo', findings: [] });
ok('inconclusivo sem cobertura indireta avisa da dívida', inconclusivoLimpo.notes.some((n) => /dívida/.test(n)));

const inconclusivoCoberto = coerceCaseVerdict({
  id: 'CT-010',
  result: 'inconclusivo',
  findings: [],
  indirectCoverage: 'e2e do backend update-capacity cobre o fluxo',
});
ok(
  'inconclusivo com cobertura indireta não gera o aviso de dívida',
  !inconclusivoCoberto.notes.some((n) => /dívida/.test(n)),
  JSON.stringify(inconclusivoCoberto.notes),
);

// ── decisão ─────────────────────────────────────────────────────────────────
const todosPass = [coerceCaseVerdict({ id: 'CT-1', result: 'pass', findings: [] })];
ok('todos pass e sem achado bloqueante => approved', decideAudit(todosPass, [], regra).decision === 'approved');
ok(
  'P1 => changes_required',
  decideAudit(todosPass, [p1], regra).decision === 'changes_required',
  decideAudit(todosPass, [p1], regra).reason,
);
ok(
  'P2 não bloqueia',
  decideAudit(todosPass, [classifyFinding({ title: 'p2', where: 'x', priority: 'P2' })], regra).decision === 'approved',
);
ok(
  'inconclusivo impede approved pleno',
  decideAudit(
    [coerceCaseVerdict({ id: 'CT-2', result: 'inconclusivo', findings: [], indirectCoverage: 'e2e' })],
    [],
    regra,
  ).decision === 'approved_with_restrictions',
);
ok(
  'bloqueado-por-dado também restringe',
  decideAudit([coerceCaseVerdict({ id: 'CT-3', result: 'bloqueado-por-dado', findings: [] })], [], regra).decision ===
    'approved_with_restrictions',
);
ok(
  'alvo que aceita não-verificado aprova pleno',
  decideAudit(
    [coerceCaseVerdict({ id: 'CT-3', result: 'bloqueado-por-dado', findings: [] })],
    [],
    { blockedPriorities: ['P0'], unverifiedBlocksApproval: false },
  ).decision === 'approved',
);

// ── cenário real: 6 inconclusivos por orçamento + P2 pendentes ──────────────
const cenario59076 = [
  coerceCaseVerdict({ id: 'CT-001', result: 'pass', findings: [] }),
  coerceCaseVerdict({ id: 'CT-007', result: 'inconclusivo', findings: [], indirectCoverage: 'e2e update-capacity' }),
  coerceCaseVerdict({ id: 'CT-009', result: 'inconclusivo', findings: [], indirectCoverage: 'e2e delete-capacity' }),
];
const achados59076 = [
  classifyFinding({ title: 'Esc não reabre o painel', where: 'capacity/Handler.vue', priority: 'P2' }),
  classifyFinding({ title: 'modal branco no escuro', where: 'capacity/Table.vue', priority: 'P2' }),
];
const decisao = decideAudit(cenario59076, achados59076, regra);
ok(
  'cenário real: só P2 + inconclusivos cobertos => approved_with_restrictions',
  decisao.decision === 'approved_with_restrictions',
  `${decisao.decision}: ${decisao.reason}`,
);
ok('cenário real: resumo de achados correto', summarizeFindings(achados59076) === 'P2 2', summarizeFindings(achados59076));

if (falhas.length > 0) {
  console.error(`\ncheck-audit-findings: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-findings: tudo ok');
