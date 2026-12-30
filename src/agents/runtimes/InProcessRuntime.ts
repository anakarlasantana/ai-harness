/**
 * PHASE-04 U3 — `InProcessRuntime`: executa o agente no MESMO processo
 * (envolve o `Orchestrator.run`). É o runtime padrão.
 */
import type { AgentRuntime, AgentTaskRequest } from './Runtime.js';
import type { TaskResult } from '../../runtime/TaskGraph.js';

export type OrchestratorExecutor = (req: AgentTaskRequest) => Promise<{ finalText: string }>;

export class InProcessRuntime implements AgentRuntime {
  readonly kind = 'in-process' as const;

  constructor(private readonly execute: OrchestratorExecutor) {}

  async run(req: AgentTaskRequest): Promise<TaskResult> {
    const r = await this.execute(req);
    const texto = (r.finalText ?? '').trim();
    return {
      status: texto.length > 0 ? 'completed' : 'failed',
      summary: texto.slice(0, 4000),
      claims: [],
      questions: [],
    };
  }
}
