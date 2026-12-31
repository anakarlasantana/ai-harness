/**
 * PHASE-04 U3 — `CliAgentRuntime`: executa o agente pelo **CLI que o alvo
 * declarar** em `agents.cli` (ex.: `cline`, `kiro-cli`, `claude`, `codex`).
 *
 * Genérico por princípio (`docs/arquitetura.md` §8): nenhum nome de binário ou
 * provedor vive aqui — o contrato do alvo declara `command`, `args` (template
 * com `{prompt}`, `{cwd}`, `{model}`, `{provider}`), `parser`
 * (`text` | `cline-json`), `timeoutMs` e `env`. Sem `agents.cli`, o runtime é
 * registrado como indisponível, com o motivo.
 */
import { spawn } from 'node:child_process';
import { LocalContextLoader } from '../../context/LocalContextLoader.js';
import { parseClineJsonl } from './ClineCliRuntime.js';
import type { AgentRuntime, AgentTaskRequest } from './Runtime.js';
import type { TaskResult } from '../../runtime/TaskGraph.js';

/** Declaração do CLI de agentes do alvo (`.harness/context.json` → `agents.cli`). */
export interface CliAgentConfig {
  /** binário no PATH (ex.: `cline`, `kiro-cli`, `claude`, `codex`). */
  command: string;
  /** template do argv: `{prompt}`, `{cwd}`, `{model}`, `{provider}`. */
  args?: string[];
  /** tempo máximo total (ms); default 20 min. */
  timeoutMs?: number;
  /** como ler a saída: `text` (default) ou `cline-json` (JSONL com run_result/usage). */
  parser?: 'text' | 'cline-json';
  /** env extra para o processo do CLI. */
  env?: Record<string, string>;
}

export class CliAgentRuntime implements AgentRuntime {
  readonly kind = 'cli-agent' as const;
  /** Motivo quando o runtime não pode executar (contrato sem `agents.cli`). */
  readonly unavailableReason?: string;
  readonly config?: CliAgentConfig;
  private readonly provider: string;

  constructor(private readonly cwd: string) {
    const cfg = LocalContextLoader.load(cwd).config as { provider?: string; agents?: { cli?: CliAgentConfig } };
    this.provider = cfg.provider ?? '';
    const cli = cfg.agents?.cli;
    if (!cli?.command) {
      this.unavailableReason = 'agents.cli não declarado no contrato do alvo (command ausente)';
      return;
    }
    this.config = cli;
  }

  /** Monta o argv do CLI (template → valores da tarefa). Exposto para teste. */
  buildArgs(req: AgentTaskRequest): string[] {
    const cfg = this.config;
    if (!cfg) return [];
    const cwd = req.cwd ?? this.cwd;
    const prompt = [req.systemPrompt?.trim(), req.userTask?.trim()].filter(Boolean).join('\n\n') || req.goal;
    const valores: Record<string, string> = { prompt, cwd, model: req.model ?? '', provider: this.provider };
    const args = (cfg.args ?? []).map((a) => a.replace(/\{(prompt|cwd|model|provider)\}/g, (_m, k: string) => valores[k] ?? ''));
    // Template sem `{prompt}`: o prompt entra no fim (contrato mais simples possível).
    if (!(cfg.args ?? []).some((a) => a.includes('{prompt}'))) args.push(prompt);
    return args;
  }

  /** Executa o CLI declarado. Não lança: devolve `TaskResult`. */
  async run(req: AgentTaskRequest): Promise<TaskResult> {
    const cfg = this.config;
    if (!cfg) {
      return { status: 'failed', summary: `CliAgentRuntime indisponível: ${this.unavailableReason}`, claims: [], questions: [] };
    }
    const cwd = req.cwd ?? this.cwd;
    const args = this.buildArgs(req);
    const timeoutMs = cfg.timeoutMs ?? 20 * 60_000;
    return new Promise<TaskResult>((resolve) => {
      const child = spawn(cfg.command, args, {
        cwd,
        env: { ...process.env, ...(cfg.env ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      function fim(r: TaskResult): void {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        req.signal?.removeEventListener('abort', abort);
        resolve(r);
      }
      function abort(): void {
        try { child.kill('SIGKILL'); } catch { /* já morreu */ }
        fim({ status: 'failed', summary: 'cancelado', claims: [], questions: [] });
      }
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* já morreu */ }
        fim({ status: 'failed', summary: `timeout (${timeoutMs} ms)`, claims: [], questions: [] });
      }, timeoutMs);
      req.signal?.addEventListener('abort', abort, { once: true });
      child.stdout?.on('data', (d) => (out += String(d)));
      child.stderr?.on('data', (d) => (err += String(d)));
      child.on('error', (e) => fim({ status: 'failed', summary: `CLI não executou (${cfg.command}): ${e.message}`.slice(0, 4000), claims: [], questions: [] }));
      child.on('close', (code) => {
        const texto = cfg.parser === 'cline-json' ? parseClineJsonl(out).text : out;
        const summary = (texto || err || out || `exit=${code}`).trim().slice(0, 4000);
        fim({ status: code === 0 ? 'completed' : 'failed', summary, claims: [], questions: [] });
      });
    });
  }
}
