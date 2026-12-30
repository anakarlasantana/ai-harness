/**
 * PHASE-03 U5 — `VerificationEngine`: a tarefa só vai a `done` se TODOS estes
 * passarem (spec 3.4):
 *
 *   1. os comandos do verificador passam NA WORKTREE da tarefa (`execSafe`
 *      declarado, no sandbox);
 *   2. o diff da worktree toca só caminhos dentro do `scope` (globs);
 *   3. cada `claims[].evidenceRef` aponta para um artefato existente e mais novo
 *      que o início da tentativa.
 *
 * O texto do modelo NUNCA vale como evidência. Verifier fraco é declarado pelo
 * alvo (`security.commands`); o `WeakenedBar` continua aplicável.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TaskNode } from './TaskGraph.js';

/** Env sem as variáveis GIT_* herdadas (o pre-commit hook as define; `-C repo` já basta). */
function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k];
  return env;
}


/** Glob simples: `*` qualquer sequência, `?` um caractere, `**` qualquer pasta. */
export function globToRegExp(glob: string): RegExp {
  const esc = glob
    .split('')
    .map((ch) => (ch === '*' ? '[^/]*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('')
    .replace(/\[\^\/\*\]\[\^\/\*\]/g, '(?:.*/)') // `**` → qualquer pasta
    .replace(/\[\^\/\*\]/g, '.*');
  return new RegExp(`^${esc}$`);
}

/** O caminho (relativo à worktree) está dentro do escopo? */
export function inScope(file: string, scope: string[]): boolean {
  const f = file.replace(/^\.\//, '').split(path.sep).join('/');
  if (scope.length === 0) return true;
  const base = path.posix.basename(f);
  return scope.some((g) => {
    // glob com barra: normaliza `**` sozinho como prefixo
    const re = globToRegExp(g.replace(/\*\*\//g, '**'));
    if (re.test(f) || (g.endsWith('**') && f.startsWith(g.slice(0, -2)))) return true;
    // escopo de BASENAME puro (o plano cita so o nome do arquivo, sem caminho):
    // `CapacitiesWithoutProfileCard.vue` casa `src/.../CapacitiesWithoutProfileCard.vue`.
    // Só para nome sem `/` e sem curinga — escopo com caminho continua fechado.
    if (!g.includes('/') && !/[*?]/.test(g)) return base === g;
    return false;
  });
}

export type VerifyFailure = 'out_of_scope' | 'verifier_failed' | 'missing_evidence' | 'stale_evidence';

export interface VerifyResult {
  ok: boolean;
  reason?: VerifyFailure;
  detail: string;
  /** arquivos alterados (diff real da worktree). */
  filesChanged: string[];
}

export interface VerifyInput {
  task: TaskNode;
  /** diretório da worktree da tarefa (onde o diff e o verificador rodam). */
  worktree: string;
  /** `startedAt` (iso) do início da tentativa — evidência tem de ser mais nova. */
  attemptStartedAt: string;
  /** Executa um comando do alvo e devolve o exit code (injetável p/ teste). */
  runCommand?: (id: string, worktree: string) => Promise<{ ok: boolean; output: string }>;
}

/** Diff da worktree: `git diff --name-only` + não rastreados (`status --porcelain`). */
export function worktreeDiff(worktree: string): string[] {
  try {
    const diff = execFileSync('git', ['-C', worktree, 'diff', '--name-only', 'HEAD'], { encoding: 'utf8', env: gitEnv() });
    const status = execFileSync('git', ['-C', worktree, 'status', '--porcelain', '-uall'], { encoding: 'utf8', env: gitEnv() });
    const set = new Set<string>();
    for (const l of diff.split('\n').filter(Boolean)) set.add(l.trim());
    for (const l of status.split('\n').filter(Boolean)) {
      const p = l.slice(3).trim().replace(/^"|"$/g, '');
      if (p) set.add(p);
    }
    return [...set];
  } catch {
    return [];
  }
}

export class VerificationEngine {
  async verify(input: VerifyInput): Promise<VerifyResult> {
    const { task, worktree, attemptStartedAt } = input;

    // 1. diff real da worktree + escopo
    const filesChanged = worktreeDiff(worktree);
    const fora = filesChanged.filter((f) => !inScope(f, task.scope));
    if (task.verifier.requireDiffInScope && fora.length > 0) {
      return { ok: false, reason: 'out_of_scope', detail: `diff fora do escopo: ${fora.join(', ')}`, filesChanged };
    }

    // 2. comandos do verificador (na worktree)
    for (const id of task.verifier.commands) {
      const r = input.runCommand ? await input.runCommand(id, worktree) : { ok: false, output: 'sem runCommand' };
      if (!r.ok) {
        return { ok: false, reason: 'verifier_failed', detail: `verificador "${id}" falhou: ${r.output.slice(0, 200)}`, filesChanged };
      }
    }

    // 3. claims: evidenceRef aponta para artefato existente e mais novo
    for (const claim of task.result?.claims ?? []) {
      const ref = claim.evidenceRef;
      const abs = path.isAbsolute(ref) ? ref : path.join(worktree, ref);
      if (!fs.existsSync(abs)) {
        return { ok: false, reason: 'missing_evidence', detail: `evidenceRef não existe: ${ref}`, filesChanged };
      }
      const mtime = fs.statSync(abs).mtime.toISOString();
      if (mtime < attemptStartedAt) {
        return { ok: false, reason: 'stale_evidence', detail: `evidenceRef antigo (${mtime} < ${attemptStartedAt}): ${ref}`, filesChanged };
      }
    }

    return { ok: true, detail: 'verificador ok + diff no escopo + evidências válidas', filesChanged };
  }
}
