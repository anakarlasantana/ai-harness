import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Caminho relativo ao repo -> linhas NOVAS alteradas. */
export type LineSet = Map<string, Set<number>>;

export interface Finding {
  file: string;
  line: number;
  message: string;
  rule?: string;
}

/** Parse de `git diff -U0`: cabeçalhos `+++ b/<path>` e hunks `@@ -a,b +c,d @@`. */
export function parseChangedLines(unifiedZeroDiff: string): LineSet {
  const result: LineSet = new Map();
  let current: Set<number> | null = null;

  for (const raw of unifiedZeroDiff.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      if (target === '/dev/null') {
        current = null; // arquivo removido: não há linhas novas
      } else {
        const rel = target.startsWith('b/') ? target.slice(2) : target;
        current = result.get(rel) ?? new Set<number>();
        result.set(rel, current);
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]); // d omitido = 1
      for (let i = 0; i < count; i++) current.add(start + i); // d=0 => nenhuma linha
    }
  }
  return result;
}

/** Executa `git diff -U0 base...head` e devolve as linhas novas alteradas. */
/** Linhas alteradas de `head` frente a `base`. Sem `head`, inclui a árvore de trabalho (o que está sendo servido e testado). */
export async function changedLines(repoPath: string, base: string, head?: string): Promise<LineSet> {
  const opts = { cwd: repoPath, maxBuffer: 256 * 1024 * 1024 };
  const range = head
    ? [`${base}...${head}`]
    : [(await execFileAsync('git', ['merge-base', base, 'HEAD'], opts)).stdout.trim()];
  const { stdout } = await execFileAsync('git', ['diff', '-U0', '--no-color', '--no-ext-diff', ...range], opts);
  return parseChangedLines(stdout);
}

/** Mantém só os achados em arquivo/linha alterados. */
export function filterToChanged(findings: Finding[], lines: LineSet): Finding[] {
  return findings.filter((f) => lines.get(f.file)?.has(f.line) === true);
}

interface EslintMessage {
  line?: number;
  message?: string;
  ruleId?: string | null;
}
interface EslintFileResult {
  filePath?: string;
  messages?: EslintMessage[];
}

/** Converte a saída de `eslint -f json` em achados com caminho relativo ao repo. */
export function parseEslintJson(json: string, repoPath: string): Finding[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const findings: Finding[] = [];
  for (const entry of data as EslintFileResult[]) {
    if (typeof entry?.filePath !== 'string' || !Array.isArray(entry.messages)) continue;
    const file = path.isAbsolute(entry.filePath)
      ? path.relative(repoPath, entry.filePath).split(path.sep).join('/')
      : entry.filePath;
    for (const msg of entry.messages) {
      if (typeof msg.line !== 'number') continue;
      const finding: Finding = { file, line: msg.line, message: msg.message ?? '' };
      if (msg.ruleId) finding.rule = msg.ruleId;
      findings.push(finding);
    }
  }
  return findings;
}

/** Converte linhas `path(l,c): error TSxxxx: msg` em achados. */
export function parseTscOutput(output: string): Finding[] {
  const findings: Finding[] = [];
  const re = /^(.+?)\((\d+),\d+\):\s+error\s+(TS\d+):\s+(.*)$/;
  for (const raw of output.split('\n')) {
    const m = re.exec(raw.replace(/\r$/, ''));
    if (!m) continue;
    findings.push({ file: m[1] ?? '', line: Number(m[2]), message: m[4] ?? '', rule: m[3] });
  }
  return findings;
}
