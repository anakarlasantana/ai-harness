import { spawn } from 'node:child_process';
import { clipSmart } from '../core/tokens.js';
import { runSandbox } from '../security/ExecutionSandbox.js';
import { LocalContextLoader } from '../context/LocalContextLoader.js';

/** PHASE-01B U3: modo do sandbox do contrato do alvo (default `none`). */
function sandboxMode(cwd: string): 'enforce' | 'warn' | 'none' {
  try {
    const s = (LocalContextLoader.load(cwd).config as { security?: { sandbox?: { mode?: 'enforce' | 'warn' | 'none' } } }).security;
    return s?.sandbox?.mode ?? 'none';
  } catch {
    return 'none';
  }
}

/**
 * Safe local command runner.
 *
 * - Runs WITHOUT a shell (no injection surface).
 * - Whitelists the first token to lint/test/build-like commands.
 * - Enforces a timeout.
 * - Clips verbose output with the smart 50/100-line heuristic (edge-case #3).
 */
export interface CommandResult {
  command: string;
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  /** Smart-clipped combined output for feeding back to the model. */
  clipped: string;
  timedOut: boolean;
}

const ALLOWED_ROOTS = new Set([
  'npm',
  'pnpm',
  'yarn',
  'npx',
  'go',
  'cargo',
  'pytest',
  'ruff',
  'mvn',
  'gradle',
  './mvnw',
  './gradlew',
  'make',
  'tsc',
  'eslint',
  'prettier',
  'vitest',
  'jest',
  // PHASE-01A U5 (H11, AUD-009): `node`, `python`, `python3`, `docker` genéricos
  // REMOVIDOS (superfície ampla; docker+grupo=root). `git` fica (uso de leitura
  // e o `checkout -b` do fix); comandos arbitrários só via `security.commands`.
  'git',
]);

export async function execSafe(
  command: string,
  cwd: string,
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv; declared?: { argv: string[] } } = {},
): Promise<CommandResult> {
  // PHASE-01A U5 (H11): `declared` = comando declarado no contrato (`security.commands`)
  // com argv fixo; roda sem pasar pela whitelist (é a via legítima fora dos genéricos).
  const argv = opts.declared ? [...opts.declared.argv] : tokenize(command);
  const root = argv[0] ?? '';
  const isAllowed =
    opts.declared !== undefined ||
    ALLOWED_ROOTS.has(root) ||
    root.startsWith('./mvnw') ||
    root.startsWith('./gradlew') ||
    // allow `<manager> run <script>` and `npx <tool>` forms
    (root === 'npm' || root === 'pnpm' || root === 'yarn');

  if (!isAllowed) {
    throw new Error(`Comando não permitido pela whitelist: "${root}"`);
  }

  const timeoutMs = opts.timeoutMs ?? 5 * 60 * 1000;

  // PHASE-01B U3: sandbox `bwrap` por perfil `exec` quando o contrato do alvo
  // liga `security.sandbox.mode: enforce`. `warn`/`none`/ausente mantêm o
  // comportamento atual (spawn direto) — nada muda até o alvo optar.
  const modo = sandboxMode(cwd);
  const useSandbox = modo === 'enforce';

  return new Promise<CommandResult>((resolve) => {
    let child;
    if (useSandbox) {
      const spec = {
        profile: 'exec' as const,
        argv: [root, ...argv.slice(1)],
        cwd,
        writable: [cwd],
        env: Object.fromEntries(Object.entries(opts.env ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
      };
      child = runSandbox(spec);
    } else {
      child = spawn(root, argv.slice(1), {
        cwd,
        shell: false,
        env: { ...process.env, ...opts.env },
      });
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString();
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      const combined = `${stdout}\n${stderr}\n${err.message}`;
      resolve({
        command,
        ok: false,
        code: null,
        stdout,
        stderr: stderr + err.message,
        clipped: clipSmart(combined),
        timedOut,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const combined = `${stdout}\n${stderr}`;
      resolve({
        command,
        ok: code === 0 && !timedOut,
        code,
        stdout,
        stderr,
        clipped: clipSmart(combined),
        timedOut,
      });
    });
  });
}

/** Split a command string into argv, honoring simple quotes. No shell eval. */
export function tokenize(command: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === ' ' || c === '\t') {
      if (cur) {
        out.push(cur);
        cur = '';
      }
      continue;
    }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}
