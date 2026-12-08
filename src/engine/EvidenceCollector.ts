import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { log } from '../core/logger.js';

const run = promisify(execFile);

/**
 * EvidenceCollector — reúne a prova que a revisão exige, antes de opinar.
 *
 * Fundamento — Lauren Tan, "All Code Is Slop" (pitfall #13):
 *   "Compiling only proves it compiles. Demand real command output, an
 *    interaction video, a read-back of the stored value, or a before-and-after
 *    profile as evidence."
 *
 * E da talk: "Review behavior and evidence, not only the diff."
 *
 * O coletor NÃO julga: ele produz artefatos. O veredito vem depois, comparando
 * critério × evidência. Separar as duas coisas é o que impede "achei que estava
 * ok" de virar laudo.
 */

export type EvidenceKind = 'diff' | 'command' | 'screenshot' | 'code';

export interface EvidenceItem {
  kind: EvidenceKind;
  /** O que esta evidência prova. */
  prova: string;
  /** Comando executado (para reprodutibilidade). */
  command?: string;
  /** Saída, caminho de artefato ou trecho de código. */
  content: string;
  /** Passou? `undefined` quando não é um check booleano (diff, screenshot). */
  ok?: boolean;
  durationMs?: number;
}

export interface CollectOptions {
  /** Raiz do workspace alvo. */
  workspaceRoot: string;
  /** Diretório onde as evidências são gravadas. */
  evidenceDir: string;
  /** Repos envolvidos na demanda. */
  repos: string[];
  /** Branch por repo (nome sem `refs/heads/`). */
  branches?: Record<string, string>;
  /** Base para o diff (default: `develop`). */
  baseBranch?: string;
  /** ID da demanda: a branch procurada é `feature/<ID>`. */
  demandId?: string;
  /** Timeout por comando. */
  timeoutMs?: number;
}

export class EvidenceCollector {
  constructor(private readonly opts: CollectOptions) {}

  /** Diff de cada repo: o que a branch mudou em relação à base. */
  async collectDiff(): Promise<EvidenceItem[]> {
    const itens: EvidenceItem[] = [];
    const base = this.opts.baseBranch ?? 'develop';

    for (const repo of this.opts.repos) {
      const cwd = path.join(this.opts.workspaceRoot, repo);
      if (!fs.existsSync(path.join(cwd, '.git'))) continue;

      // Branch da demanda: a declarada, ou a que existe com o ID (feature/<id>).
      const declarada = this.opts.branches?.[repo];
      const alvo = declarada ?? (await detectDemandBranch(cwd, this.opts.demandId)) ?? 'HEAD';

      try {
        const { stdout } = await run('git', ['diff', '--stat', `${base}...${alvo}`], { cwd, timeout: 30_000 });
        itens.push({
          kind: 'diff',
          prova: `${repo}: arquivos alterados em relação a ${base}`,
          command: `git diff --stat ${base}...${alvo}`,
          content: stdout.trim() || '(nenhuma diferença)',
        });
      } catch (err) {
        itens.push({
          kind: 'diff',
          prova: `${repo}: diff indisponível`,
          command: `git diff --stat ${base}...${alvo}`,
          content: (err as Error).message.split('\n')[0] ?? 'erro',
          ok: false,
        });
      }
    }

    return itens;
  }

  /** Roda um comando de verificação e guarda a saída real (clipada). */
  async collectCommand(repo: string, command: string, prova: string): Promise<EvidenceItem> {
    const cwd = path.join(this.opts.workspaceRoot, repo);
    const startedAt = Date.now();
    const [bin, ...args] = command.split(' ');

    try {
      const { stdout, stderr } = await run(bin ?? 'npm', args, {
        cwd,
        timeout: this.opts.timeoutMs ?? 600_000,
        maxBuffer: 8 * 1024 * 1024,
        shell: false,
      });

      return {
        kind: 'command',
        prova,
        command: `(${repo}) ${command}`,
        content: clip(`${stdout}\n${stderr}`.trim()),
        ok: true,
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message: string };
      return {
        kind: 'command',
        prova,
        command: `(${repo}) ${command}`,
        content: clip(`${e.stdout ?? ''}\n${e.stderr ?? e.message}`.trim()),
        ok: false,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  /** Registra um screenshot já capturado (MCP Playwright ou script externo). */
  registerScreenshot(caminho: string, prova: string): EvidenceItem {
    const existe = fs.existsSync(caminho);
    const tamanho = existe ? fs.statSync(caminho).size : 0;

    if (!existe) log.warn(`EvidenceCollector: screenshot ausente em ${caminho}`);

    return {
      kind: 'screenshot',
      prova,
      content: existe ? `${path.relative(this.opts.workspaceRoot, caminho)} (${(tamanho / 1024).toFixed(0)} KB)` : 'ausente',
      ok: existe && tamanho > 0,
    };
  }

  /** Diretório de evidência desta execução. */
  ensureEvidenceDir(runId: string): string {
    const dir = path.join(this.opts.workspaceRoot, this.opts.evidenceDir, runId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
}

function clip(texto: string, max = 4_000): string {
  if (texto.length <= max) return texto;
  const linhas = texto.split('\n');
  return [...linhas.slice(0, 50), `… (${linhas.length - 150} linhas omitidas)`, ...linhas.slice(-100)].join('\n');
}


/** Procura a branch da demanda (feature/ID) que difere da base. */
async function detectDemandBranch(cwd: string, demandId?: string): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['branch', '--format=%(refname:short)', '--list', 'feature/*'], {
      cwd,
      timeout: 15_000,
    });
    const candidatas = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (candidatas.length === 0) return null;

    // A branch da demanda carrega o ID: `feature/<ID>`.
    if (demandId) {
      const exata = candidatas.find((b) => b === `feature/${demandId}` || b.startsWith(`feature/${demandId}-`));
      if (exata) return exata;
    }

    return null;
  } catch {
    return null;
  }
}
