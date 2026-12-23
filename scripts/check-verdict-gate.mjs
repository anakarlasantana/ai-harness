#!/usr/bin/env node
/**
 * check-verdict-gate.mjs — laudo e artefatos não podem dar dois vereditos.
 *
 * Caso real (HU 70691): 37 pass + 1 inconclusivo com a política `unverifiedBlocksApproval`
 * ligada. O laudo disse `approved_with_restrictions` e o `--autonomous` disse REPROVADA, porque
 * cada motor lia a política de um jeito. Mede: a leitura única da política, a tabela de
 * concordância, a leitura da decisão no laudo e a família `verdict` do portão.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluateAuditVerdict, verdictAgrees, readLaudoDecision } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditVerdict.js'));
const { deriveStateDecision } = await import(path.join(RAIZ, 'dist', 'audit', 'StateDecision.js'));
const { decideAudit } = await import(path.join(RAIZ, 'dist', 'audit', 'FindingClassifier.js'));
const { evaluateGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

// ── o caso da 70691, nos três motores ──
const casos = [...Array.from({ length: 37 }, (_, i) => ({ ct: `CT-${i + 1}`, status: 'pass' })), { ct: 'CT-038', status: 'inconclusivo' }];
const verdict = evaluateAuditVerdict({ planCases: casos, unverifiedBlocksApproval: true }).state;
const estado = deriveStateDecision({ cases: casos, unverifiedBlocksApproval: true }).decision;
const laudo = decideAudit(casos.map((c) => ({ ct: c.ct, finalResult: c.status })), [], { blockedPriorities: ['P0', 'P1'], unverifiedBlocksApproval: true }).decision;
ok('70691: veredito é PENDENTE (não REPROVADA)', verdict === 'PENDENTE', verdict);
ok('70691: estado é approved_with_restrictions', estado === 'approved_with_restrictions', estado);
ok('70691: laudo é approved_with_restrictions', laudo === 'approved_with_restrictions', laudo);
ok('70691: os três motores concordam', verdictAgrees(laudo, verdict) && verdictAgrees(estado, verdict));

// ── tabela ──
ok('approved ↔ APROVADA', verdictAgrees('approved', 'APROVADA') && !verdictAgrees('approved', 'PENDENTE'));
ok('ressalva aceita PENDENTE e APROVADA', verdictAgrees('approved_with_restrictions', 'PENDENTE') && verdictAgrees('approved_with_restrictions', 'APROVADA'));
ok('mutação: ressalva NÃO aceita REPROVADA', !verdictAgrees('approved_with_restrictions', 'REPROVADA'));
ok('changes_required ↔ REPROVADA|PENDENTE', verdictAgrees('changes_required', 'REPROVADA') && !verdictAgrees('changes_required', 'APROVADA'));

// ── leitura da decisão ──
ok('lê do cabeçalho do harness', readLaudoDecision('# L\n\n**Decisão:** `approved_with_restrictions`\n') === 'approved_with_restrictions');
ok('lê da seção Decisão (laudo manual)', readLaudoDecision('# L\n\n## Decisão\n\n**Aprovado com ressalvas (`approved_with_restrictions`).**\n\n## Outra\napproved') === 'approved_with_restrictions');
ok('não confunde approved com approved_with_restrictions', readLaudoDecision('## Decisão\n`approved`\n') === 'approved');
ok('sem decisão: null', readLaudoDecision('# laudo sem decisão') === null);

// ── portão ──
const matrix = { totalCaptures: 0, gaps: [], captures: [], inspected: 0 };
const base = { plan: null, laudo: '', matrix, reportedCases: [], requiredSections: [], executed: false, uiCases: [], waived: [] };
const vg = (extra) => evaluateGate({ ...base, ...extra }).gaps.filter((g) => g.kind === 'verdict');
ok('portão: exigido e divergente reprova', vg({ verdictGate: { required: true, agrees: false, detail: 'x' } }).length === 1);
ok('portão: exigido e concordante passa', vg({ verdictGate: { required: true, agrees: true, detail: '' } }).length === 0);
ok('mutação: não exigido nunca reprova', vg({ verdictGate: { required: false, agrees: false, detail: 'x' } }).length === 0);
ok('portão: dispensa `n/a veredito` com motivo vale', vg({ verdictGate: { required: true, agrees: false, detail: 'x' }, waived: [{ item: 'veredito', reason: 'decisão do PO registrada no card' }] }).length === 0);

// ── falha continua falha ──
ok('mutação: falha confirmada segue REPROVADA', evaluateAuditVerdict({ planCases: [{ ct: 'CT-1', status: 'fail' }], unverifiedBlocksApproval: true }).state === 'REPROVADA');

if (falhas.length) { console.error(`\n✗ check:verdict-gate — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:verdict-gate');
