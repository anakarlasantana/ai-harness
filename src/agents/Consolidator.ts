/**
 * PHASE-04 U7 — `Consolidator`: relatório final ESTRUTURADO por tarefa
 * (critério → evidência → arquivos → agente → modelo → custo). Não é
 * concatenação do texto dos especialistas: o texto livre fica como anexo dentro
 * do envelope DADO (SUP-10).
 */
import { wrapData } from '../security/ContentTrust.js';
import type { TaskNode } from '../runtime/TaskGraph.js';

export interface ConsolidatedTask {
  id: string;
  state: string;
  criteria: string[];
  evidence: Array<{ kind: string; ref: string; ok: boolean }>;
  filesChanged: string[];
  agent?: string;
  model?: string;
  cost?: { credits?: number; tokens?: number };
}

export interface ConsolidatedReport {
  v: 1;
  traceId: string;
  tasks: ConsolidatedTask[];
  /** Anexo: texto livre dos especialistas, DENTRO do envelope DADO. */
  annexes: string[];
  allFinal: boolean;
}

export function consolidate(traceId: string, tasks: TaskNode[], opts: { filesChangedByTask?: Record<string, string[]> } = {}): ConsolidatedReport {
  const consolidated: ConsolidatedTask[] = tasks.map((t) => ({
    id: t.id,
    state: t.state,
    criteria: t.result?.claims.map((c) => c.criterion) ?? [],
    evidence: t.evidence.map((e) => ({ kind: e.kind, ref: e.ref, ok: e.ok })),
    filesChanged: opts.filesChangedByTask?.[t.id] ?? [],
    ...(t.agent?.persona ? { agent: t.agent.persona } : {}),
    ...(t.agent?.model ? { model: t.agent.model } : {}),
  }));

  // texto livre dos especialistas como anexo DENTRO do envelope DADO (nunca \"solto\")
  const annexes = tasks
    .filter((t) => t.result?.summary)
    .map((t) => wrapData(`tool:task:${t.id}`, t.result!.summary, 'summary'));

  // SUP-10: conclusão exige todas as tarefas finais em done/integrated
  const allFinal = tasks.length > 0 && tasks.every((t) => t.state === 'done' || t.state === 'integrated');

  return { v: 1, traceId, tasks: consolidated, annexes, allFinal };
}
