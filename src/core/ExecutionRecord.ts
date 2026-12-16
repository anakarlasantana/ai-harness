import { z } from 'zod';

/**
 * Lifecycle status of a task as it moves through the delivery pipeline.
 * Mirrors the CLI stages: plan -> code -> qa -> (rework loop) -> sync.
 */
export const EXECUTION_STATUSES = [
  'planned',
  'coded',
  'qa-passed',
  'qa-failed',
  'reworked',
  'synced',
  'error',
] as const;

export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/**
 * One entry in the structured execution trace that powers the local
 * dashboard (timeline, persona transitions, AI "thought" log).
 */
export const ExecutionTraceEntrySchema = z.object({
  timestamp: z.string(),
  activePersona: z.string(),
  status: z.enum(['thinking', 'tool_executed', 'success', 'error']),
  toolCalled: z.string().optional(),
  thought: z.string().optional(),
  /** Model used for this iteration (cost visibility). */
  model: z.string().optional(),
  /** MON-001: identidade de agente (persona@trace.squad) — opcional, compatível. */
  agentId: z.string().optional(),
  /** MON-001: agente pai (null = orquestrador) — opcional, compatível. */
  parentId: z.string().nullable().optional(),
  /** MON-001: fase do agente no palco — opcional, compatível. */
  phase: z.string().optional(),
});

export type ExecutionTraceEntry = z.infer<typeof ExecutionTraceEntrySchema>;

/**
 * Um passo de verificação (prontidão ou jornada). É o que o dashboard mostra
 * linha a linha — e o que sobrevive ao `evidence/` descartável.
 */
export const TestStepSchema = z.object({
  name: z.string(),
  status: z.enum(['running', 'passed', 'failed', 'skipped']),
  durationMs: z.number().optional(),
  detail: z.string().optional(),
});

/** Uma execução de verificação de uma aplicação. */
export const TestRunSchema = z.object({
  id: z.string(),
  /** `readiness` = gates do repositório; `e2e` = jornada ponta-a-ponta. */
  kind: z.enum(['readiness', 'e2e', 'api']),
  journey: z.string().optional(),
  command: z.string().default(''),
  status: z.enum(['running', 'passed', 'failed']),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  durationMs: z.number().optional(),
  steps: z.array(TestStepSchema).default([]),
  facts: z
    .object({
      fiveXX: z.number().default(0),
      consoleErrors: z.number().default(0),
    })
    .default({ fiveXX: 0, consoleErrors: 0 }),
  evidenceDir: z.string().optional(),
  digestPath: z.string().optional(),
  /** Resumo curto para o card do dashboard. */
  headline: z.string().optional(),
});

export type TestRun = z.infer<typeof TestRunSchema>;

/**
 * The episodic memory record persisted at `.harness/tasks/<taskId>.json`.
 *
 * This is the long-term, low-cost memory that lets a very old task be
 * reworked later without re-reading the whole repository: it remembers the
 * architecture decision, which files were touched, the full QA feedback
 * timeline, and the step-by-step execution trace.
 */
export const ExecutionRecordSchema = z.object({
  id: z.string().min(1),
  status: z.enum(EXECUTION_STATUSES),
  description: z.string().default(''),
  /** Output of the planning (plan) stage. */
  architectureDecision: z.string().default(''),
  /** Files the harness manipulated across all stages. */
  filesChanged: z.array(z.string()).default([]),
  /** Timeline of reworks / bugs reported by QA. */
  qaFeedbackHistory: z.array(z.string()).default([]),
  /** Structured trace per ReAct iteration (dashboard). */
  executionTrace: z.array(ExecutionTraceEntrySchema).default([]),
  /** Execuções de verificação (prontidão e ponta-a-ponta) desta task. */
  testRuns: z.array(TestRunSchema).default([]),
  /**
   * Custo por etapa desta execução — a medição que faltava.
   *
   * Sem isso, "reduzir custo" era opinião: a tabela `agents.byStage` era
   * aplicada, mas ninguém somava o que cada etapa gastou. `credits` é o
   * multiplicador declarado do modelo × unidades, não a fatura do provedor
   * (a CLI do Kiro não devolve consumo por chamada).
   */
  cost: z
    .array(
      z.object({
        stage: z.string(),
        model: z.string(),
        effort: z.string().optional(),
        credits: z.number().default(0),
        units: z.number().default(1),
        at: z.string().optional(),
      }),
    )
    .default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ExecutionRecord = z.infer<typeof ExecutionRecordSchema>;

/** Build a fresh task record with sane defaults. */
export function createExecutionRecord(id: string, description = ''): ExecutionRecord {
  const now = new Date().toISOString();
  return {
    id,
    status: 'planned',
    description,
    architectureDecision: '',
    filesChanged: [],
    qaFeedbackHistory: [],
    executionTrace: [],
    testRuns: [],
    cost: [],
    createdAt: now,
    updatedAt: now,
  };
}
