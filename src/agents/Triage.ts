/**
 * PHASE-04 U5 — `Triage`: a triagem DETERMINÍSTICA (sem LLM) escolhe entre
 * um agente único, um grafo do plano aprovado ou o Supervisor (spec 3.4).
 *
 * | Classe   | Caminho                                                      |
 * | Trivial  | 1 agente, sem grafo (comportamento do `run` atual)            |
 * | Normal   | grafo do plano aprovado (Fase 3), sem Supervisor              |
 * | Complexa | Supervisor (risco do G2, ≥2 repositórios ou sem plano)       |
 *
 * Os sinais são os existentes: tamanho do pedido, spec aprovada com plano
 * (`TaskPlan`), `evaluatePlanRisk`, número de repositórios.
 */

export type TriageClass = 'trivial' | 'normal' | 'complex';

export interface TriageInput {
  /** Texto do pedido. */
  prompt: string;
  /** Existe plano aprovado (`tarefas.md`/`tasks.md`) com tarefas? */
  hasApprovedPlan: boolean;
  /** Número de tarefas do plano. */
  taskCount?: number;
  /** `evaluatePlanRisk(plano).exige` (G2). */
  requiresHumanRisk?: boolean;
  /** Repositórios tocados pelo escopo do plano. */
  repoCount?: number;
}

export interface TriageResult {
  cls: TriageClass;
  reason: string;
}

const READ_ONLY = /(onde fica|onde está|onde esta|explica|o que é|o que e|mostra|liste|lista |procure|busque|leia|leitura|explique|qual |quais )/i;
const WRITE_HINT = /(implemente|implementa|corrija|corrige|adicione|adiciona|crie|criar|refatore|refatora|mude|muda|remova|remove|write|implement|fix|add|create|refactor)/i;

export function triage(input: TriageInput): TriageResult {
  // 1. Complexa: risco do G2, ≥2 repositórios, ou (pede escrita e) sem plano.
  if (input.requiresHumanRisk === true) return { cls: 'complex', reason: 'risco do G2 (evaluatePlanRisk)' };
  if ((input.repoCount ?? 0) >= 2) return { cls: 'complex', reason: `${input.repoCount} repositórios` };
  if (!input.hasApprovedPlan && WRITE_HINT.test(input.prompt)) {
    return { cls: 'complex', reason: 'pede escrita sem plano aprovado' };
  }

  // 2. Normal: plano aprovado, sem risco e sem ser trivial.
  if (input.hasApprovedPlan && (input.taskCount ?? 0) >= 1) {
    return { cls: 'normal', reason: `plano aprovado com ${input.taskCount} tarefa(s)` };
  }

  // 3. Trivial: leitura/pergunta, sem plano.
  if (READ_ONLY.test(input.prompt) || !WRITE_HINT.test(input.prompt)) {
    return { cls: 'trivial', reason: 'pedido de leitura/pergunta (1 agente, sem grafo)' };
  }

  return { cls: 'trivial', reason: 'sem sinais de complexidade' };
}
