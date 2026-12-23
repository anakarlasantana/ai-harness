/**
 * AuditVerdict — o veredito de 3 estados da auditoria, derivado de artefato.
 *
 * PROBLEMA MEDIDO (HU 70154): o laudo saiu "aprovado com ressalvas" com 16 CTs,
 * ressalvas que dependiam de teste e nenhuma métrica separando execução de
 * aprovação. O time não conseguia responder "quantos cenários obrigatórios
 * foram executados? quantos passaram?". A decisão virava opinião do agente.
 *
 * REGRA (missão §8): a aprovação é derivada de resultado verificável, nunca de
 * prosa. Três estados:
 *
 *   APROVADA  — todos os CTs obrigatórios executados E aprovados, sem bloqueio
 *   REPROVADA — existe falha confirmada / bug bloqueante
 *   PENDENTE  — existe CT obrigatório não executado, bloqueio ou evidência faltando
 *
 * E quatro taxas SEPARADAS (não um só "% verde"):
 *   cobertura de requisitos · cobertura de cenários · execução · aprovação
 *
 * Fundamento (Lauren Tan, 2:58): o que o código pode provar não pode ficar a
 * cargo de alguém lembrar de preencher — e "100% verde" com falha é mentira.
 */

export type AuditState = 'APROVADA' | 'REPROVADA' | 'PENDENTE';

export interface VerdictCase {
  /** Id do CT (`CT-001`). */
  ct: string;
  /** Status do resultado (`pass|fail|inconclusivo|bloqueado-por-dado`) ou null se não executado. */
  status: 'pass' | 'fail' | 'inconclusivo' | 'bloqueado-por-dado' | null;
  /** Requisito(s) que o cenário cobre (quando o plano declara). */
  requirement?: string;
  /** Todos os requisitos que o cenário cobre (faixa expandida). */
  requirements?: string[];
}

export interface VerdictInput {
  /** Casos do plano (o universo obrigatório). Vazio = plano ausente. */
  planCases: VerdictCase[];
  /** Requisitos do card/spec que precisam ter ao menos um cenário. */
  requirements?: string[];
  /** Prioridades de achado bloqueantes (default P0/P1). */
  blockedPriorities?: string[];
  /** Prioridade por achado encontrado. */
  findingPriorities?: string[];
  /** `true` quando inconclusivo impede aprovação plena (política do alvo). */
  unverifiedBlocksApproval?: boolean;
}

export interface VerdictMetrics {
  planned: number;
  executed: number;
  passed: number;
  failed: number;
  /** Inconclusivo ou bloqueado-por-dado. */
  pending: number;
  /** Casos do plano sem nenhum resultado. */
  notExecuted: number;
  executionRate: number;
  /** % de aprovação sobre os EXECUTADOS (passed / executed). */
  approvalRate: number;
  scenarioCoverage: number;
  requirementCoverage: number;
  requirementsWithoutCase: string[];
}

export interface VerdictResult {
  state: AuditState;
  metrics: VerdictMetrics;
  reason: string;
  blockers: string[];
}

/** Avalia o veredito. Puro, determinístico: a mesma entrada dá a mesma saída. */
export function evaluateAuditVerdict(input: VerdictInput): VerdictResult {
  const cases = input.planCases ?? [];
  const requirements = input.requirements ?? [];
  const blocked = new Set(input.blockedPriorities ?? ['P0', 'P1']);

  const executed = cases.filter((c) => c.status !== null);
  const passed = executed.filter((c) => c.status === 'pass');
  const failed = executed.filter((c) => c.status === 'fail');
  const pending = executed.filter((c) => c.status === 'inconclusivo' || c.status === 'bloqueado-por-dado');
  const notExecuted = cases.length - executed.length;

  // Requisitos: os que o plano/spec declara. Sem declaração = não cobra (0 gaps).
  // Cada cenário pode cobrir VÁRIOS requisitos (`R1–R6` expandido pelo parser).
  const comCenario = new Set<string>();
  for (const c of cases) {
    for (const r of c.requirements ?? []) if (r.trim()) comCenario.add(r.trim());
    if (c.requirement?.trim()) comCenario.add(c.requirement.trim());
  }
  const requirementsWithoutCase = requirements.filter(
    (r) => comCenario.size > 0 && !comCenario.has(r),
  );
  const requirementCoverage = requirements.length === 0
    ? (comCenario.size > 0 ? 100 : 0)
    : Math.round(((requirements.length - requirementsWithoutCase.length) / requirements.length) * 100);

  const pct = (n: number, d: number) => (d <= 0 ? 0 : Math.round((n / d) * 100));
  const metrics: VerdictMetrics = {
    planned: cases.length,
    executed: executed.length,
    passed: passed.length,
    failed: failed.length,
    pending: pending.length,
    notExecuted,
    executionRate: pct(executed.length, cases.length),
    approvalRate: pct(passed.length, executed.length),
    scenarioCoverage: pct(executed.length, cases.length),
    requirementCoverage,
    requirementsWithoutCase,
  };

  const blockers: string[] = [];

  if (cases.length === 0) {
    blockers.push('plano ausente: nenhum cenário obrigatório declarado');
  }

  const bloqueantes = (input.findingPriorities ?? []).filter((p) => blocked.has(p));
  if (bloqueantes.length > 0) {
    blockers.push(`achado(s) bloqueante(s): ${[...new Set(bloqueantes)].join(', ')}`);
  }

  if (failed.length > 0) {
    blockers.push(`${failed.length} cenário(s) com falha: ${failed.map((c) => c.ct).join(', ')}`);
  }

  if (notExecuted > 0) {
    blockers.push(`${notExecuted} cenário(s) obrigatório(s) NÃO executado(s): ${cases.filter((c) => c.status === null).map((c) => c.ct).join(', ')}`);
  }

  if (pending.length > 0) {
    blockers.push(
      `${pending.length} cenário(s) sem verificação conclusiva: ${pending.map((c) => c.ct).join(', ')}`,
    );
  }

  if (requirementsWithoutCase.length > 0) {
    blockers.push(`requisito(s) sem cenário: ${requirementsWithoutCase.join(', ')}`);
  }

  // Ordem dos estados: falha confirmada vence (REPROVADA); depois pendência;
  // só sem bloqueio nenhum vira APROVADA. `unverifiedBlocksApproval` decide se
  // `inconclusivo`/`bloqueado` vira REPROVADA ou PENDENTE.
  let state: AuditState;
  let reason: string;

  if (failed.length > 0 || bloqueantes.length > 0) {
    state = 'REPROVADA';
    reason = failed.length > 0
      ? `${failed.length} falha(s) confirmada(s) de ${executed.length} executado(s)`
      : `achado bloqueante: ${[...new Set(bloqueantes)].join(', ')}`;
  } else if (notExecuted > 0 || pending.length > 0 || cases.length === 0 || requirementsWithoutCase.length > 0) {
    state = 'PENDENTE';
    reason = cases.length === 0
      ? 'sem plano de cenários'
      : notExecuted > 0
        ? `${notExecuted} cenário(s) obrigatório(s) não executado(s)`
        : pending.length > 0
          ? `${pending.length} cenário(s) sem verificação conclusiva`
          : `requisito(s) sem cenário: ${requirementsWithoutCase.join(', ')}`;
    // `unverifiedBlocksApproval: false` é o alvo dizendo que inconclusivo não impede
    // aprovação. Com a política ligada (default), inconclusivo fica PENDENTE e NUNCA vira
    // REPROVADA: reprovar é para falha confirmada. Antes os três motores liam a mesma
    // política de três jeitos (laudo: ressalva; estado: changes_required; veredito:
    // REPROVADA) e o mesmo caso saía com dois vereditos (HU 70691).
    const soInconclusivo = notExecuted === 0 && cases.length > 0 && requirementsWithoutCase.length === 0;
    if (input.unverifiedBlocksApproval === false && pending.length > 0 && soInconclusivo) {
      state = 'APROVADA';
      reason = `política do alvo: inconclusivo não impede aprovação (${pending.length})`;
    }
  } else {
    state = 'APROVADA';
    reason = `todos os ${cases.length} cenário(s) executados e aprovados`;
  }

  return { state, metrics, reason, blockers };
}

/** Renderiza o bloco de métricas (vai para o laudo e o terminal). */
export function renderVerdict(result: VerdictResult): string {
  const m = result.metrics;
  const l: string[] = [];
  l.push(`Veredito: ${result.state} — ${result.reason}`);
  l.push(
    `  cenários: ${m.planned} planejados · ${m.executed} executados · ${m.passed} passou · ${m.failed} falhou · ${m.pending} sem conclusão · ${m.notExecuted} não executado`,
  );
  l.push(
    `  taxas: execução ${m.executionRate}% · aprovação ${m.approvalRate}% · cobertura de cenários ${m.scenarioCoverage}% · cobertura de requisitos ${m.requirementCoverage}%`,
  );
  if (result.blockers.length) {
    l.push('  bloqueios:');
    for (const b of result.blockers) l.push(`    - ${b}`);
  }
  return l.join('\n');
}

/** Decisão do laudo (motor `decideAudit`). */
export type LaudoDecision = 'approved' | 'approved_with_restrictions' | 'changes_required';

/**
 * Tabela de concordância entre a decisão do laudo e o veredito de 3 estados.
 *
 * É algoritmo, não política: o significado de cada estado é o mesmo em qualquer alvo.
 * `approved_with_restrictions` aceita PENDENTE porque ressalva é justamente "não pleno".
 */
export const VERDICT_AGREEMENT: Record<LaudoDecision, AuditState[]> = {
  approved: ['APROVADA'],
  approved_with_restrictions: ['APROVADA', 'PENDENTE'],
  changes_required: ['REPROVADA', 'PENDENTE'],
};

export function verdictAgrees(decision: LaudoDecision, state: AuditState): boolean {
  return VERDICT_AGREEMENT[decision].includes(state);
}

/** Lê a decisão declarada num laudo (`` `approved…` `` na seção Decisão ou no cabeçalho). */
export function readLaudoDecision(laudo: string): LaudoDecision | null {
  const trecho = /## Decisão([\s\S]*?)(?:\n## |$)/i.exec(laudo)?.[1] ?? laudo.slice(0, 2000);
  const m = /\b(approved_with_restrictions|changes_required|approved)\b/.exec(trecho)
    ?? /\*\*Decisão:\*\*\s*`?(approved_with_restrictions|changes_required|approved)/.exec(laudo);
  return (m?.[1] as LaudoDecision | undefined) ?? null;
}
