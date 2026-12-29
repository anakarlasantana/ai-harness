import { spawnSync, type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * ExecutionSandbox — isola cada processo filho do harness num sandbox `bwrap`
 * com perfil por consumidor (PHASE-01B U1, AUD-004/005/023).
 *
 * Sem acesso ao `$HOME` real nem às credenciais que não lhe pertencem. O `run`
 * falha fechado se o bwrap não subir. O `probe` é chamado pelo `ai ops doctor`.
 */

export type SandboxProfile = 'exec' | 'mcp-local' | 'mcp-net' | 'agent-cli';

export interface SandboxSpec {
  profile: SandboxProfile;
  argv: string[];
  /** dentro de uma montagem gravável. */
  cwd: string;
  /** worktree, cache do pacote quando necessário. */
  writable?: string[];
  /** runtime (node prefix), cache npx do servidor, ~/.harness/allowed_signers. */
  readonly?: string[];
  /** do CredentialBroker (PHASE-01A U4). */
  env?: Record<string, string>;
  limits?: { cpuSec?: number; memMb?: number; nproc?: number; wallMs?: number };
}

const BWRAP = '/usr/bin/bwrap';

/** Perfis que recebem rede do host (H2): `mcp-net` e `agent-cli`. */
const PROFILE_HAS_NET: Record<SandboxProfile, boolean> = {
  exec: false,
  'mcp-local': false,
  'mcp-net': true,
  'agent-cli': true,
};

/** Prefixo do node (dir de `process.execPath`), montado só leitura no sandbox. */
function nodePrefix(): string {
  return path.dirname(process.execPath);
}

/** Monta os argumentos do `bwrap` para um perfil/spec. Determinístico. */
export function buildBwrapArgs(spec: SandboxSpec): string[] {
  const args: string[] = ['--unshare-all'];
  if (PROFILE_HAS_NET[spec.profile]) args.push('--share-net');

  args.push(
    '--die-with-parent',
    '--new-session',
    '--cap-drop', 'ALL',
    '--hostname', 'sandbox',
  );

  // runtime base (read-only)
  args.push(
    '--ro-bind', '/usr', '/usr',
    '--symlink', 'usr/bin', '/bin',
    '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64',
    '--symlink', 'usr/sbin', '/sbin',
  );
  for (const p of ['/etc/ssl', '/etc/ca-certificates']) {
    if (fs.existsSync(p)) args.push('--ro-bind', p, p);
  }
  if (PROFILE_HAS_NET[spec.profile]) {
    if (fs.existsSync('/etc/resolv.conf')) args.push('--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf');
  }
  for (const p of ['/etc/hosts', '/etc/passwd', '/etc/group']) {
    if (fs.existsSync(p)) args.push('--ro-bind', p, p);
  }

  // /proc próprio, /dev, /tmp, $HOME vazio (tmpfs), /run
  args.push(
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--tmpfs', spec.env?.HOME || os.homedir() || '/tmp/home-sandbox',
    '--tmpfs', '/run',
  );

  // prefixo do node (read-only)
  const np = nodePrefix();
  args.push('--ro-bind', np, np);

  // montagens declaradas (gravável / somente leitura)
  for (const w of spec.writable ?? []) args.push('--bind', w, w);
  for (const r of spec.readonly ?? []) args.push('--ro-bind', r, r);

  args.push('--chdir', spec.cwd, '--clearenv');
  for (const [k, v] of Object.entries(spec.env ?? {})) args.push('--setenv', k, v);

  args.push('--', ...spec.argv);
  return args;
}

/**
 * Executa `bwrap … /bin/true` para confirmar que o sandbox funciona nesta
 * máquina. `ok:false` quando bwrap não existe ou falha (o `execSafe` em
 * `enforce` recusa).
 */
export function probe(): { ok: boolean; reason?: string } {
  if (!fs.existsSync(BWRAP)) return { ok: false, reason: `bwrap ausente em ${BWRAP}` };
  try {
    const r = spawnSync(BWRAP, buildBwrapArgs({ profile: 'exec', argv: ['/bin/true'], cwd: '/tmp' }), {
      encoding: 'utf8',
    });
    if (r.status === 0) return { ok: true };
    return { ok: false, reason: (r.stderr || '').trim() || `bwrap saiu ${r.status}` };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/** Lança o processo dentro do sandbox. Falha fechada se o bwrap não subir. */
export function runSandbox(spec: SandboxSpec): ChildProcess {
  if (!fs.existsSync(BWRAP)) throw new Error(`Sandbox indisponível: ${BWRAP} não existe (falha fechada)`);
  return spawn(BWRAP, buildBwrapArgs(spec), { cwd: spec.cwd, shell: false });
}
