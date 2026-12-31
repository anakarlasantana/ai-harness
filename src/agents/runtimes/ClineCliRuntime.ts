/**
 * PHASE-05/06 — `ClineCliRuntime`: executa o agente pelo **Cline CLI** (`cline`)
 * num diretório (worktree da tarefa). O Cline é o "chat" que escreve código com
 * as ferramentas do provedor (deepseek etc.) — o plano interno não tem ferramenta
 * de arquivo, por isso o fluxo novo delega ao Cline.
 *
 * Roda em yolo (`--yolo`) com `--provider`/`--model` declarados e devolve um
 * `TaskResult` com o resumo da execução.
 */
import { spawn } from 'node:child_process';

export interface ClineCliOptions {
  /** diretório onde o Cline roda (worktree da tarefa). */
  cwd: string;
  /** provider do Cline (default: openai — o endpoint openai-compatible do alvo). */
  provider?: string;
  /** modelo (default: deepseek-flash). */
  model?: string;
  /** confia no diretório sem prompt (required para worktree novo). */
  trust?: boolean;
  /** timeout total (ms). */
  timeoutMs?: number;
  /** log opcional de cada linha. */
  onLine?: (line: string) => void;
}

/** Uso informado pelo Cline no `run_result` (o provedor informa → tokens reais). */
export interface ClineCliUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalCost?: number;
}

export interface ClineCliResult {
  ok: boolean;
  exitCode: number | null;
  text: string;
  iterations?: number;
  /** uso do provedor quando o Cline informa (para o 6.4 medir custo real). */
  usage?: ClineCliUsage;
  /** duração que o Cline mediu (ms), quando informa. */
  durationMs?: number;
}

/** Lê o JSONL do Cline (`run_result`): texto, iterações, `usage` e duração. */
export function parseClineJsonl(out: string): { text: string; iterations?: number; usage?: ClineCliUsage; durationMs?: number } {
  let text = '';
  let iterations: number | undefined;
  let usage: ClineCliUsage | undefined;
  let durationMs: number | undefined;
  for (const line of out.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const j = JSON.parse(t) as {
        type?: string;
        text?: string;
        iterations?: number;
        durationMs?: number;
        usage?: ClineCliUsage;
        aggregateUsage?: ClineCliUsage;
      };
      if (j.type === 'run_result') {
        text = j.text ?? '';
        iterations = j.iterations;
        durationMs = typeof j.durationMs === 'number' ? j.durationMs : undefined;
        // O provedor informa usage → tokens reais (não estimar).
        const u = j.usage ?? j.aggregateUsage;
        if (u && typeof u === 'object') usage = u;
      }
    } catch { /* linha não-JSON */ }
  }
  return { text, iterations, usage, durationMs };
}

/** Executa `cline` com um prompt no diretório dado. Não lança: devolve o resultado. */
export function runClineCli(prompt: string, opts: ClineCliOptions): Promise<ClineCliResult> {
  const args = [
    '--provider', opts.provider ?? 'openai',
    '--model', opts.model ?? 'deepseek-flash',
    '--yolo',
    '--json',
    '-c', opts.cwd,
    prompt,
  ];
  return new Promise<ClineCliResult>((resolve) => {
    // Seam de teste: `CLINE_BIN` troca o binário (default: `cline` do PATH).
    const bin = process.env.CLINE_BIN?.trim() || 'cline';
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.trust ? { CLINE_TRUST_WORKSPACE: '1' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try { child.kill('SIGKILL'); } catch { /* já morreu */ }
        resolve({ ok: false, exitCode: null, text: 'timeout' });
      }
    }, opts.timeoutMs ?? 15 * 60_000);
    const emit = (chunk: string, isErr: boolean): void => {
      if (isErr) err += chunk;
      else out += chunk;
      if (opts.onLine) for (const l of chunk.split('\n')) if (l.trim()) opts.onLine(l);
    };
    child.stdout?.on('data', (d) => emit(String(d), false));
    child.stderr?.on('data', (d) => emit(String(d), true));
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      // o Cline emite JSONL; o `run_result` traz texto/iters/uso.
      const parsed = parseClineJsonl(out);
      let text = parsed.text;
      if (!text) text = (out || err).slice(0, 2000);
      resolve({ ok: code === 0, exitCode: code, text: text.slice(0, 4000), iterations: parsed.iterations, usage: parsed.usage, durationMs: parsed.durationMs });
    });
    child.on('error', (e) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ ok: false, exitCode: null, text: `cline não executou: ${e.message}` });
    });
  });
}
