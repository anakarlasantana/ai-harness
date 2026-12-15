#!/usr/bin/env node
/**
 * check-audit-autonomy.mjs — a próxima ação da auditoria é derivada de artefato.
 *
 * Prova (missão §2, §4.1, §7):
 *  1. sem impacto → 'impact'; sem plano → 'plan';
 *  2. CT obrigatório sem execução → 'run' (nunca 'done');
 *  3. teto de rodadas atingido → para com stop=max-rounds (não vira loop);
 *  4. orçamento esgotado → para com stop=budget;
 *  5. bug aguardando reteste → 'retest';
 *  6. laudo velho → 'laudo'; portão pendente → 'gate';
 *  7. APROVADA e não publicada → 'publish'; tudo feito → 'done';
 *  8. bloqueio externo → para com stop=blocked citando o motivo.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { nextAction } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditAutonomy.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const base = {
  impactGenerated: true,
  planReady: true,
  planned: 3,
  executed: 3,
  awaitingRetest: 0,
  laudoFresh: true,
  gateOk: true,
  published: true,
  state: 'APROVADA',
  round: 1,
  maxRounds: 3,
  maxAttempts: 3,
  budgetExhausted: false,
};

ok('sem impacto => impact', nextAction({ ...base, impactGenerated: false }).action === 'impact');
ok('sem plano => plan', nextAction({ ...base, planReady: false }).action === 'plan');
ok('CT sem execução => run', nextAction({ ...base, executed: 2 }).action === 'run');
ok('CT sem execução NUNCA é done', nextAction({ ...base, executed: 1 }).action !== 'done');

const teto = nextAction({ ...base, executed: 1, round: 3, maxRounds: 3 });
ok('teto de rodadas => done + stop max-rounds', teto.action === 'done' && teto.stop?.where === 'max-rounds', JSON.stringify(teto));
ok('o motivo do stop é declarado', (teto.why ?? '').length > 10, teto.why);

const orc = nextAction({ ...base, executed: 1, budgetExhausted: true });
ok('orçamento esgotado => stop budget', orc.stop?.where === 'budget', JSON.stringify(orc));

ok('bug aguardando reteste => retest', nextAction({ ...base, awaitingRetest: 2 }).action === 'retest');
ok('laudo velho => laudo', nextAction({ ...base, laudoFresh: false }).action === 'laudo');
ok('portão pendente => gate', nextAction({ ...base, gateOk: false }).action === 'gate');
ok('APROVADA não publicada => publish', nextAction({ ...base, published: false, state: 'APROVADA' }).action === 'publish');
ok('REPROVADA não publica', nextAction({ ...base, published: false, state: 'REPROVADA' }).action === 'done');
ok('tudo feito => done', nextAction(base).action === 'done');

const bloqueado = nextAction({ ...base, blocked: 'GEMINI_API_KEY ausente' });
ok('bloqueio externo => done + stop blocked', bloqueado.action === 'done' && bloqueado.stop?.where === 'blocked', JSON.stringify(bloqueado));
ok('bloqueio cita o motivo exato', (bloqueado.why ?? '').includes('GEMINI_API_KEY'), bloqueado.why);

// ── 9. snapshot: `laudo` velho → gera → vira `done` (ler arquivos reais) ──
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { evaluateAutonomous } from '../dist/audit/AuditAutonomous.js';

const ws = mkdtempSync(path.join(tmpdir(), 'harness-auto-snap-'));
writeFileSync(path.join(ws, 'impacto.md'), '# impacto');
writeFileSync(path.join(ws, 'resultado-ct.json'), JSON.stringify([{ ct: 'CT-001', status: 'pass', evidence: 'ok' }]));
writeFileSync(path.join(ws, 'laudo.md'), '# laudo antigo');
// laudo mais VELHO que o resultado
const velho = new Date(Date.now() - 60000);
utimesSync(path.join(ws, 'laudo.md'), velho, velho);

const cases = [{ ct: 'CT-001', status: 'pass', requirements: ['R1'] }];
let snap = evaluateAutonomous({ id: '99999', auditDir: ws, cases, requirements: ['R1'] });
ok('snapshot: laudo velho → ação laudo', snap.decision.action === 'laudo', snap.decision.action);

// simula a geração do laudo (mais novo que o resultado)
writeFileSync(path.join(ws, 'laudo.md'), '# laudo novo\n\n## Portão\nok');
snap = evaluateAutonomous({ id: '99999', auditDir: ws, cases, requirements: ['R1'] });
ok('snapshot: laudo novo → não pede laudo de novo', snap.decision.action !== 'laudo', snap.decision.action);
// ── 10. awaitingRetest so conta `aguardando-reteste` (nao `aberto`) ─────────
const wsB = mkdtempSync(path.join(tmpdir(), 'harness-auto-bugs-'));
writeFileSync(path.join(wsB, 'impacto.md'), '# i');
writeFileSync(path.join(wsB, 'resultado-ct.json'), JSON.stringify([{ ct: 'CT-001', status: 'fail', evidence: 'x' }]));
writeFileSync(path.join(wsB, 'laudo.md'), '# l');
writeFileSync(path.join(wsB, 'bugs.json'), JSON.stringify({ id: '99999', bugs: [{ id: 'BUG-001', ct: 'CT-001', status: 'aberto', title: 't', where: 'w', severity: 'P2', origin: 'produto', demand: '99999', retestAttempts: 0, createdAt: 'x', updatedAt: 'x' }] }));
const snapAberto = evaluateAutonomous({ id: '99999', auditDir: wsB, cases: [{ ct: 'CT-001', status: 'fail' }], requirements: ['R1'] });
ok('bug aberto NAO faz awaitingRetest', snapAberto.awaitingRetest === 0, String(snapAberto.awaitingRetest));
ok('bug aberto NAO vira acao retest', snapAberto.decision.action !== 'retest', snapAberto.decision.action);

writeFileSync(path.join(wsB, 'bugs.json'), JSON.stringify({ id: '99999', bugs: [{ id: 'BUG-001', ct: 'CT-001', status: 'aguardando-reteste', title: 't', where: 'w', severity: 'P2', origin: 'produto', demand: '99999', retestAttempts: 0, createdAt: 'x', updatedAt: 'x' }] }));
const snapAwait = evaluateAutonomous({ id: '99999', auditDir: wsB, cases: [{ ct: 'CT-001', status: 'fail' }], requirements: ['R1'] });
ok('bug aguardando-reteste => awaitingRetest 1', snapAwait.awaitingRetest === 1, String(snapAwait.awaitingRetest));
ok('bug aguardando-reteste => acao retest', snapAwait.decision.action === 'retest', snapAwait.decision.action);
rmSync(wsB, { recursive: true, force: true });

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-audit-autonomy: tudo ok');
  process.exit(0);
}
console.error('  FAIL audit-autonomy:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
