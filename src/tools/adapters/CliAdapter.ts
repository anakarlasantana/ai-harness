/**
 * PHASE-02 U5 — `CliAdapter`: roda uma CLI declarada pelo alvo.
 *
 * O `argv` é MODELO FIXO (primeiro token é o binário). O argumento que o
 * modelo passa NÃO vira token de shell: o comando vai sem shell (`execSafe`
 * com `spawn(..., shell:false)`), e cada argumento é um elemento do argv
 * (T-18: `; rm -rf` não executa nada — vira literal se passar na validação).
 */
import { execSafe } from '../../engine/CommandRunner.js';

export interface CliRunResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export class CliAdapter {
  /** Executa o comando declarado com os argumentos já validados (array). */
  async run(argv: string[], cwd: string, timeoutMs: number): Promise<CliRunResult> {
    const r = await execSafe('', cwd, { timeoutMs, declared: { argv } });
    return { ok: r.ok, code: r.code, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut };
  }
}
