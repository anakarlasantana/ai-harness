/**
 * PHASE-04 U3 — `CliAgentRuntime`: CONDICIONAL ao T-SBX-03 (SSO real do Kiro
 * dentro do bwrap). Enquanto o T-SBX-03 não tiver passado, o runtime fica
 * registrado como NÃO ENTREGUE com o motivo (spec 3.7 critério 8 / gate).
 */
import type { AgentRuntime, AgentTaskRequest } from './Runtime.js';
import type { TaskResult } from '../../runtime/TaskGraph.js';

export class CliAgentRuntime implements AgentRuntime {
  readonly kind = 'cli-agent' as const;
  readonly unavailableReason =
    'T-SBX-03: o SSO real do Kiro dentro do bwrap é HIPÓTESE — exige o Kiro real; não testável deterministicamente (PHASE-01B U4 BLOCKED)';

  async run(_req: AgentTaskRequest): Promise<TaskResult> {
    return {
      status: 'failed',
      summary: `CliAgentRuntime não entregue: ${this.unavailableReason}`,
      claims: [],
      questions: [],
    };
  }
}
