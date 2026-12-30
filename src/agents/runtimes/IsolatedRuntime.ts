/**
 * PHASE-04 U3 — `IsolatedRuntime`: roda o agente num PROCESSO Node no sandbox
 * (isola memória e sistema de arquivos do pai). Recebe um executável e o argv.
 */
import { spawn } from 'node:child_process';
import type { AgentRuntime, AgentTaskRequest } from './Runtime.js';
import type { TaskResult } from '../../runtime/TaskGraph.js';

export class IsolatedRuntime implements AgentRuntime {
  readonly kind = 'isolated' as const;

  constructor(private readonly command: { bin: string; args: string[]; cwd: string }) {}

  async run(req: AgentTaskRequest): Promise<TaskResult> {
    return new Promise<TaskResult>((resolve) => {
      const child = spawn(this.command.bin, this.command.args, {
        cwd: this.command.cwd,
        env: { ...process.env, HARNESS_AGENT_TASK: JSON.stringify(req) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout?.on('data', (d) => (out += String(d)));
      const abort = (): void => { child.kill('SIGKILL'); };
      req.signal?.addEventListener('abort', abort);
      child.on('close', (code) => {
        req.signal?.removeEventListener('abort', abort);
        try {
          const parsed = JSON.parse(out) as TaskResult;
          resolve(parsed);
        } catch {
          resolve(code === 0
            ? { status: 'completed', summary: out.slice(0, 4000), claims: [], questions: [] }
            : { status: 'failed', summary: `runtime isolado saiu com ${code}`, claims: [], questions: [] });
        }
      });
    });
  }
}
