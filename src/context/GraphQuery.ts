import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { log } from '../core/logger.js';

/**
 * GraphQuery — ponte para o knowledge graph do alvo (binário `graphify`).
 *
 * MOTIVAÇÃO: ler arquivos em massa é o caminho mais caro em tokens. O grafo
 * responde "onde está" e "o que se conecta a isto" devolvendo um subgrafo
 * focado. Esta classe é **tolerante à ausência**: sem binário, sem grafo ou
 * com timeout, ela devolve vazio e o harness segue o fluxo normal (nunca
 * quebra por causa do grafo).
 *
 * O app declara tudo em `.harness/context.json → graphify`:
 *   { enabled, command, budgetTokens, timeoutMs, graphFile, scope }
 * `scope` mapeia repo → graph.json próprio (consulta focada por repo).
 */

export interface GraphifyConfig {
  enabled?: boolean;
  command?: string;
  budgetTokens?: number;
  timeoutMs?: number;
  graphFile?: string;
  scope?: Record<string, string>;
}

export interface GraphQueryResult {
  /** Texto do subgrafo já clipado pelo orçamento de tokens. */
  text: string;
  /** Comando executado (para o trace/dashboard). */
  command: string;
  /** Arquivo de grafo usado. */
  graphFile: string;
  /** Quantos nós o grafo devolveu, quando informado pelo binário. */
  nodes?: number;
  /** Motivo de não haver resultado (binário ausente, grafo ausente, erro). */
  skipped?: string;
  durationMs: number;
}

type GraphVerb = 'query' | 'path' | 'explain' | 'affected';

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_BUDGET_TOKENS = 1200;

export class GraphQuery {
  private readonly cwd: string;
  private readonly config: GraphifyConfig;

  constructor(cwd: string, config: GraphifyConfig = {}) {
    this.cwd = cwd;
    this.config = config;
  }

  /** Grafo a usar para um repo declarado, caindo no grafo raiz. */
  graphFileFor(repo?: string): string {
    const declared = repo ? this.config.scope?.[repo] : undefined;
    const rel = declared ?? this.config.graphFile ?? 'graphify-out/graph.json';
    return path.isAbsolute(rel) ? rel : path.join(this.cwd, rel);
  }

  /** O grafo existe e está legível? (checagem barata, sem executar nada) */
  available(repo?: string): boolean {
    if (this.config.enabled === false) return false;
    try {
      return fs.statSync(this.graphFileFor(repo)).size > 0;
    } catch {
      return false;
    }
  }

  /** Pergunta por conceito/funcionalidade. */
  query(question: string, repo?: string): Promise<GraphQueryResult> {
    return this.run('query', [question], repo);
  }

  /** Caminho de dependência entre dois símbolos. */
  pathBetween(from: string, to: string, repo?: string): Promise<GraphQueryResult> {
    return this.run('path', [from, to], repo);
  }

  /** Explicação de um nó e seus vizinhos. */
  explain(symbol: string, repo?: string): Promise<GraphQueryResult> {
    return this.run('explain', [symbol], repo);
  }

  /** Quem é afetado por um símbolo (travessia reversa — "quem consome"). */
  affected(symbol: string, repo?: string): Promise<GraphQueryResult> {
    return this.run('affected', [symbol, '--depth', '2'], repo);
  }

  /** Executa um verbo do graphify com o grafo explícito e budget de tokens. */
  private run(verb: GraphVerb, args: string[], repo?: string): Promise<GraphQueryResult> {
    const startedAt = Date.now();
    const graphFile = this.graphFileFor(repo);
    const budget = this.config.budgetTokens ?? DEFAULT_BUDGET_TOKENS;
    const timeout = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const bin = this.config.command ?? 'graphify';
    const command = [bin, verb, ...args, '--graph', graphFile, '--budget', String(budget)].join(' ');

    const empty = (skipped: string): GraphQueryResult => ({
      text: '',
      command,
      graphFile,
      skipped,
      durationMs: Date.now() - startedAt,
    });

    if (this.config.enabled === false) return Promise.resolve(empty('graphify desabilitado no contexto'));
    if (!fs.existsSync(graphFile)) return Promise.resolve(empty(`grafo ausente: ${graphFile}`));

    return new Promise<GraphQueryResult>((resolve) => {
      execFile(
        bin,
        [verb, ...args, '--graph', graphFile, '--budget', String(budget)],
        { cwd: this.cwd, timeout, maxBuffer: 8 * 1024 * 1024, shell: false },
        (error, stdout) => {
          if (error) {
            const motivo =
              (error as NodeJS.ErrnoException).code === 'ENOENT'
                ? `binário ${bin} não encontrado no PATH`
                : `graphify ${verb} falhou: ${error.message.split('\n')[0]}`;
            log.debug(`GraphQuery: ${motivo}`);
            resolve(empty(motivo));
            return;
          }

          const text = (stdout ?? '').trim();
          if (!text) {
            resolve(empty('grafo respondeu vazio'));
            return;
          }

          const nodes = /(\d+)\s+nodes? found/i.exec(text);
          resolve({
            text: clipByTokens(text, budget),
            command,
            graphFile,
            nodes: nodes?.[1] ? Number(nodes[1]) : undefined,
            durationMs: Date.now() - startedAt,
          });
        },
      );
    });
  }
}

/**
 * Clip por orçamento de tokens (~4 chars/token). Corta em linha inteira para
 * não deixar o modelo com uma referência `arquivo:linha` truncada ao meio.
 */
export function clipByTokens(text: string, budgetTokens: number): string {
  const maxChars = Math.max(400, budgetTokens * 4);
  if (text.length <= maxChars) return text;

  const cut = text.slice(0, maxChars);
  const lastNewline = cut.lastIndexOf('\n');
  const body = lastNewline > 0 ? cut.slice(0, lastNewline) : cut;
  return `${body}\n[clip: orçamento de ${budgetTokens} tokens atingido]`;
}
