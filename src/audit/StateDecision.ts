/**
 * StateDecision — qual decisão o estado da demanda pode registrar.
 *
 * PROBLEMA MEDIDO (auditoria do Improvement 61321): `ai verify audit 61321 --state`
 * gravou `auditoria pendente · nenhum achado · 0/0 capturas` num laudo
 * `changes_required` com 35 capturas inspecionadas. O `runState` passava
 * `decision: 'pendente'` e `matrix: { totalCaptures: 0 }` como **constantes** e
 * nunca lia o laudo nem `resultado-ct.json`. Pior: o `--state` fazia *append*,
 * então rodar de novo empilhava outra linha falsa — o `59076.md` ficou
 * contaminado do mesmo jeito.
 *
 * SOLUÇÃO — a decisão é **derivada** de artefato, nunca inventada:
 *   1. sem `resultado-ct.json` não existe execução: grava `nao_verificado` e
 *      diz o que falta, em vez de fingir uma auditoria;
 *   2. com resultados, a decisão vem do veredito (laudo) ou é calculada das
 *      mesmas regras do gate (`decide`);
 *   3. a contagem de capturas vem da matriz, não de um zero fixo.
 *
 * Fundamento (Lauren Tan, pirâmide da confiança): uma decisão que o código pode
 * provar não deve depender de alguém lembrar de preencher. Este módulo existe
 * para que a asserção de `check-audit-state.mjs` tenha o que medir.
 */

import type { CaseStatus } from './CaseResults.js';

/** Decisões que o estado aceita. `nao_verificado` é o piso honesto. */
export type StateDecision =
  | 'approved'
  | 'approved_with_restrictions'
  | 'changes_required'
  | 'nao_verificado';

/** Uma linha do `resultado-ct.json`, reduzida ao que a decisão precisa. */
export interface StateCase {
  ct: string;
  status: CaseStatus;
}

export interface StateDecisionInput {
  /** Casos executados (vazio = nenhum artefato de execução). */
  cases: StateCase[];
  /** Veredito já escrito no laudo, quando houver. Vence o cálculo. */
  laudoDecision?: StateDecision | null;
  /** Capturas inspecionadas de fato (da matriz de evidência). */
  inspectedCaptures?: number;
  /** Prioridades bloqueantes declaradas pelo alvo (`decide.blockedPriorities`). */
  blockedPriorities?: string[];
  /** Achados com prioridade, para saber se algum bloqueia. */
  findingPriorities?: string[];
  /** `decide.unverifiedBlocksApproval`: inconclusivo impede aprovação plena. */
  unverifiedBlocksApproval?: boolean;
}

export interface StateDecisionResult {
  decision: StateDecision;
  /** Por que essa decisão (vai para o estado, para ninguém adivinhar). */
  reason: string;
  /** `true` quando há artefato suficiente para registrar veredito. */
  hasEvidence: boolean;
  /** O que falta, quando não há evidência. */
  missing: string[];
  inspectedCaptures: number;
  totalCases: number;
}

/**
 * Deriva a decisão a partir de artefatos.
 *
 * Nunca devolve `pendente`: esse valor não é decisão, é ausência de trabalho —
 * e foi justamente ele que enganou a leitura do estado.
 */
export function deriveStateDecision(input: StateDecisionInput): StateDecisionResult {
  const cases = input.cases ?? [];
  const inspected = Math.max(0, input.inspectedCaptures ?? 0);
  const base = { inspectedCaptures: inspected, totalCases: cases.length };

  if (cases.length === 0) {
    return {
      ...base,
      decision: 'nao_verificado',
      hasEvidence: false,
      missing: ['resultado-ct.json (nenhum caso executado)'],
      reason: 'sem execução registrada: não há veredito a gravar',
    };
  }

  // O laudo é a fonte do veredito quando existe (o cálculo é o fallback).
  if (input.laudoDecision) {
    return {
      ...base,
      decision: input.laudoDecision,
      hasEvidence: true,
      missing: [],
      reason: 'decisão lida do laudo',
    };
  }

  const blocked = new Set(input.blockedPriorities ?? ['P0', 'P1']);
  const bloqueantes = (input.findingPriorities ?? []).filter((p) => blocked.has(p));
  if (bloqueantes.length > 0) {
    return {
      ...base,
      decision: 'changes_required',
      hasEvidence: true,
      missing: [],
      reason: `achado(s) bloqueante(s): ${[...new Set(bloqueantes)].join(', ')}`,
    };
  }

  const reprovados = cases.filter((c) => c.status === 'fail');
  if (reprovados.length > 0) {
    return {
      ...base,
      decision: 'changes_required',
      hasEvidence: true,
      missing: [],
      reason: `${reprovados.length} caso(s) com falha: ${reprovados.map((c) => c.ct).join(', ')}`,
    };
  }

  // `bloqueado-por-dado` também não é aprovação: falta massa, não passou.
  const inconclusivos = cases.filter((c) => c.status === 'inconclusivo' || c.status === 'bloqueado-por-dado');
  if (inconclusivos.length > 0) {
    // Mesma leitura de `decideAudit` (o laudo): a política impede aprovação PLENA, então
    // inconclusivo é ressalva; `false` declara que não impede. Nunca vira changes_required:
    // isso é para falha confirmada (antes cada motor lia a política de um jeito — HU 70691).
    const naoImpede = input.unverifiedBlocksApproval === false;
    return {
      ...base,
      decision: naoImpede ? 'approved' : 'approved_with_restrictions',
      hasEvidence: true,
      missing: [],
      reason: `${inconclusivos.length} caso(s) sem verificação conclusiva: ${inconclusivos.map((c) => c.ct).join(', ')}`,
    };
  }

  return {
    ...base,
    decision: 'approved',
    hasEvidence: true,
    missing: [],
    reason: `todos os ${cases.length} caso(s) com resultado favorável`,
  };
}

/** A decisão gravada no estado bate com a que os artefatos sustentam? */
export function decisionMatchesArtifacts(
  gravada: string | null | undefined,
  derivada: StateDecisionResult,
): boolean {
  if (!gravada) return false;
  // Sem artefato, só `nao_verificado` é honesto — qualquer outra coisa é inventada.
  if (!derivada.hasEvidence) return gravada === 'nao_verificado';
  return gravada === derivada.decision;
}
