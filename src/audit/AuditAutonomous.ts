import fs from 'node:fs';
import path from 'node:path';
import { evaluateAuditVerdict, renderVerdict, type AuditState, type VerdictCase, type VerdictResult } from './AuditVerdict.js';
import { nextAction, type AutonomyAction, type AutonomyDecision, type AutonomyState } from './AuditAutonomy.js';
import { openBugs, readBugLedger, renderBugLedger, type BugLedgerFile } from './BugLedger.js';

/**
 * AuditAutonomous — o estado da auditoria autônoma, lido SÓ de artefatos.
 *
 * PROBLEMA MEDIDO (HU 70154): sem um agregador, ninguém respondia "o que falta
 * agora? qual o veredito? quais bugs estão abertos?". Cada etapa era digitada
 * à mão e a parada virava "continue" do usuário.
 *
 * Este módulo NÃO executa testes (isso é do comando/runner do alvo) — ele lê
 * os artefatos (`plano`, `resultado-ct.json`, `bugs.json`, `laudo.md`,
 * `impacto.md`) e devolve: o veredito de 3 estados, a próxima ação e se pode
 * publicar no card. É o "cérebro" determinístico que o `--autonomous` drive.
 */

export interface AutonomousSnapshot {
  id: string;
  auditDir: string;
  impactGenerated: boolean;
  planReady: boolean;
  planned: number;
  executed: number;
  awaitingRetest: number;
  laudoFresh: boolean;
  packageRequired: boolean;
  packageFresh: boolean;
  gateOk: boolean;
  published: boolean;
  verdict: VerdictResult;
  decision: AutonomyDecision;
  bugs: BugLedgerFile;
  /** Primeiras linhas do `autonomy.json`, quando existe. */
  round: number;
}

export interface SnapshotInput {
  id: string;
  auditDir: string;
  /** Casos do plano com status (o `resultado-ct.json` já cruzado). */
  cases: VerdictCase[];
  /** Requisitos exigidos (card/spec). */
  requirements?: string[];
  findingPriorities?: string[];
  blockedPriorities?: string[];
  unverifiedBlocksApproval?: boolean;
  maxRounds?: number;
  /** Pacote de QA: exigido pelo alvo e em dia? (calculado por quem conhece o layout). */
  packageRequired?: boolean;
  packageFresh?: boolean;
}

/** Comprime "pass"/"fail"/"inconclusivo" num balanço de bugs aguardando reteste. */
function awaitingRetestCount(bugs: BugLedgerFile): number {
  // So `aguardando-reteste` (a correcao foi entregue e o CT precisa re-rodar).
  // `aberto` e um bug sem correcao: nao e reteste, e incluí-lo fazia o
  // `nextAction` pedir `retest` para sempre (sem nada para executar).
  return openBugs(bugs).filter((b) => b.status === 'aguardando-reteste').length;
}

/** Lê o estado de rodada gravado (para não virar loop). */
export function readAutonomyState(auditDir: string, id: string): AutonomyState {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(auditDir, 'autonomy.json'), 'utf8')) as AutonomyState;
    if (d && d.id === id) return d;
  } catch {
    // ausente: começa do zero
  }
  return { id, round: 1, history: [], updatedAt: new Date().toISOString() };
}

/**
 * Avalia o estado atual dos artefatos → veredito + próxima ação.
 * Puro sobre o filesystem (não escreve nada).
 */
export function evaluateAutonomous(input: SnapshotInput): AutonomousSnapshot {
  const { auditDir, id } = input;
  const impactGenerated = fs.existsSync(path.join(auditDir, 'impacto.md'));
  const planReady = input.cases.length > 0;
  const executed = input.cases.filter((c) => c.status !== null).length;

  const bugs = readBugLedger(auditDir, id);
  const awaiting = awaitingRetestCount(bugs);

  const laudoPath = path.join(auditDir, 'laudo.md');
  const gatePath = path.join(auditDir, 'laudo.md');
  const laudoMtime = fs.existsSync(laudoPath) ? fs.statSync(laudoPath).mtimeMs : 0;
  const resultadoMtime = fs.existsSync(path.join(auditDir, 'resultado-ct.json'))
    ? fs.statSync(path.join(auditDir, 'resultado-ct.json')).mtimeMs
    : 0;
  const laudoFresh = laudoMtime > 0 && laudoMtime >= resultadoMtime;
  const laudoTxt = fs.existsSync(gatePath) ? fs.readFileSync(gatePath, 'utf8') : '';
  // O PORTÃO é quem libera APROVADA (missão §8). Ele é gerado pelo
  // `runLaudoGate` e pode ser `⛔ ... NÃO passou` ou `✗`/`pendência(s)`.
  const portaoTxt = /## Portão([\s\S]*?)(?:\n## |$)/i.exec(laudoTxt)?.[1] ?? '';
  const portaoFalhou = /⛔|NÃO passou|NAO passou|✗|pendência\(s\)/i.test(portaoTxt);
  const gateOk = laudoTxt.length > 0 && !portaoFalhou;

  let verdict = evaluateAuditVerdict({
    planCases: input.cases,
    requirements: input.requirements,
    findingPriorities: input.findingPriorities,
    blockedPriorities: input.blockedPriorities,
    unverifiedBlocksApproval: input.unverifiedBlocksApproval,
  });

  // O Quality Gate libera `APROVADA`: se o portão (gerado no laudo) reprovou,
  // o veredito NÃO pode ser APROVADA — desce para PENDENTE com o bloqueio.
  if (verdict.state === 'APROVADA' && !gateOk && laudoTxt.length > 0) {
    verdict = {
      ...verdict,
      state: 'PENDENTE',
      reason: 'portão com pendência — Quality Gate não libera APROVADA',
      blockers: [...verdict.blockers, 'portão com pendência (ver ## Portão no laudo)'],
    };
  }

  const published = fs.existsSync(path.join(auditDir, 'published.json'));
  const state = readAutonomyState(auditDir, id);

  const decision = nextAction({
    impactGenerated,
    planReady,
    planned: input.cases.length,
    executed,
    awaitingRetest: awaiting,
    laudoFresh,
    packageRequired: input.packageRequired ?? false,
    packageFresh: input.packageFresh ?? true,
    gateOk,
    published,
    state: verdict.state,
    round: state.round,
    maxRounds: input.maxRounds ?? 3,
    maxAttempts: 3,
    budgetExhausted: false,
  });

  return {
    id,
    auditDir,
    impactGenerated,
    planReady,
    planned: input.cases.length,
    executed,
    awaitingRetest: awaiting,
    laudoFresh,
    packageRequired: input.packageRequired ?? false,
    packageFresh: input.packageFresh ?? true,
    gateOk,
    published,
    verdict,
    decision,
    bugs,
    round: state.round,
  };
}

/** Renderiza o relatório do ciclo autônomo (o que o usuário vê). */
export function renderAutonomous(snap: AutonomousSnapshot): string {
  const l: string[] = [];
  l.push(`── Auditoria autônoma ${snap.id} · rodada ${snap.round}`);
  l.push(renderVerdict(snap.verdict));
  l.push('');
  l.push(`Próxima ação: ${snap.decision.action} — ${snap.decision.why}`);
  if (snap.decision.stop) l.push(`  parada: ${snap.decision.stop.where} (${snap.decision.stop.reason})`);
  l.push('');
  l.push(renderBugLedger(snap.bugs));
  return l.join('\n');
}
