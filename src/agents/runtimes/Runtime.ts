/**
 * PHASE-04 U3 — contrato comum dos runtimes de agente.
 *
 * Um runtime executa UMA tarefa de um agente e devolve um `TaskResult`. Os três:
 *   - `InProcessRuntime` — envolve o `Orchestrator.run` (mesmo processo);
 *   - `IsolatedRuntime` — processo Node no sandbox;
 *   - `CliAgentRuntime` — o CLI que o alvo declarar em `agents.cli` (genérico).
 */
import type { TaskResult } from '../../runtime/TaskGraph.js';

export interface AgentTaskRequest {
  agentId: string;
  role: string;
  taskId: string;
  goal: string;
  /** system prompt do papel. */
  systemPrompt: string;
  /** contexto (arquivos, regras) — já sanitizado pelo chamador. */
  userTask: string;
  model?: string;
  /** diretório de trabalho do runtime (ex.: worktree da tarefa). */
  cwd?: string;
  signal?: AbortSignal;
}

export interface AgentRuntime {
  readonly kind: 'in-process' | 'isolated' | 'cli-agent';
  /** Por que este runtime não está disponível (quando for o caso). */
  unavailableReason?: string;
  run(req: AgentTaskRequest): Promise<TaskResult>;
}
