#!/usr/bin/env node
/**
 * check-audit-verdict.mjs — o veredito de 3 estados não pode ser opinião.
 *
 * Prova (missão §8):
 *  1. o exemplo do §8: 20 planejados, 20 executados, 18 pass, 2 fail →
 *     execução 100%, aprovação 90%, REPROVADA (nunca "100% verde com falha");
 *  2. CT obrigatório não executado → PENDENTE (não é pass nem ressalva);
 *  3. achado P0/P1 → REPROVADA mesmo com todos os CTs pass;
 *  4. inconclusivo → PENDENTE (nunca REPROVADA: isso é falha confirmada); `false` aprova;
 *  5. requisito sem cenário → bloqueio;
 *  6. mutação negativa: um único `pass` sem executar todos → não aprova.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { evaluateAuditVerdict, renderVerdict } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditVerdict.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const casos = (n, statusFn) =>
  Array.from({ length: n }, (_, i) => ({ ct: `CT-${String(i + 1).padStart(3, '0')}`, status: statusFn(i) }));

// ── 1. exemplo literal do §8 ───────────────────────────────────────────────
const ex = evaluateAuditVerdict({
  planCases: casos(20, (i) => (i < 18 ? 'pass' : 'fail')),
  requirements: ['CA1'],
});
ok('20/20 executados, 18 pass, 2 fail => REPROVADA', ex.state === 'REPROVADA', ex.state);
ok('execução 100%', ex.metrics.executionRate === 100, String(ex.metrics.executionRate));
ok('aprovação 90%', ex.metrics.approvalRate === 90, String(ex.metrics.approvalRate));
ok('não declara 100% verde com falha', ex.state !== 'APROVADA');

// ── 2. CT obrigatório não executado => PENDENTE ────────────────────────────
const naoExec = evaluateAuditVerdict({
  planCases: [
    { ct: 'CT-001', status: 'pass' },
    { ct: 'CT-002', status: null },
    { ct: 'CT-003', status: null },
  ],
});
ok('CT não executado => PENDENTE', naoExec.state === 'PENDENTE', naoExec.state);
ok('conta 2 não executados', naoExec.metrics.notExecuted === 2, String(naoExec.metrics.notExecuted));
ok('bloqueio cita os CTs', naoExec.blockers.some((b) => b.includes('CT-002')), JSON.stringify(naoExec.blockers));

// ── 3. achado bloqueante => REPROVADA mesmo com tudo pass ──────────────────
const p1 = evaluateAuditVerdict({
  planCases: casos(3, () => 'pass'),
  findingPriorities: ['P1'],
});
ok('P1 com tudo pass => REPROVADA', p1.state === 'REPROVADA', p1.state);

// ── 4. inconclusivo => PENDENTE; política manda virar REPROVADA ────────────
const inconclusivo = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'pass' }, { ct: 'CT-002', status: 'inconclusivo' }],
});
ok('inconclusivo => PENDENTE', inconclusivo.state === 'PENDENTE', inconclusivo.state);
const inconclusivoStrict = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'pass' }, { ct: 'CT-002', status: 'inconclusivo' }],
  unverifiedBlocksApproval: true,
});
ok('unverifiedBlocksApproval => inconclusivo fica PENDENTE (não REPROVADA)', inconclusivoStrict.state === 'PENDENTE', inconclusivoStrict.state);
const inconclusivoLivre = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'pass' }, { ct: 'CT-002', status: 'inconclusivo' }],
  unverifiedBlocksApproval: false,
});
ok('unverifiedBlocksApproval:false => inconclusivo não impede aprovação', inconclusivoLivre.state === 'APROVADA', inconclusivoLivre.state);
const falhaComInconclusivo = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'fail' }, { ct: 'CT-002', status: 'inconclusivo' }],
  unverifiedBlocksApproval: false,
});
ok('mutação: falha confirmada continua REPROVADA mesmo com a política desligada', falhaComInconclusivo.state === 'REPROVADA', falhaComInconclusivo.state);

// ── 5. requisito sem cenário => bloqueio ───────────────────────────────────
const req = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'pass', requirement: 'CA1' }],
  requirements: ['CA1', 'CA2'],
});
ok('requisito sem cenário => PENDENTE', req.state === 'PENDENTE', req.state);
ok('lista o requisito descoberto', req.metrics.requirementsWithoutCase.includes('CA2'), JSON.stringify(req.metrics.requirementsWithoutCase));

// ── 6. mutação negativa: 1 pass não aprova o universo ──────────────────────
const umPass = evaluateAuditVerdict({
  planCases: [{ ct: 'CT-001', status: 'pass' }, { ct: 'CT-002', status: null }],
});
ok('mutação: 1 pass + 1 não executado NÃO aprova', umPass.state !== 'APROVADA', umPass.state);

// ── 7. APROVADA só quando tudo executado e passou ──────────────────────────
const aprovada = evaluateAuditVerdict({ planCases: casos(4, () => 'pass'), requirements: [] });
ok('tudo executado e pass => APROVADA', aprovada.state === 'APROVADA', aprovada.state);
ok('render mostra estado e taxas', /APROVADA/.test(renderVerdict(aprovada)) && /aprovação/.test(renderVerdict(aprovada)));

if (falhas.length === 0) {
  console.log('\ncheck-audit-verdict: tudo ok');
  process.exit(0);
}
console.error('  FAIL audit-verdict:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
