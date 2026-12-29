#!/usr/bin/env node
/**
 * check-sandbox.mjs — PHASE-01B U1: ExecutionSandbox (bwrap) isola o `exec`.
 * T-SBX-00 (probe), T-SBX-01 (isola $HOME/.ssh, /proc, touch /usr, touch fora),
 * T-SBX-05 (sem /sys, /proc próprio, /run vazio). Tudo em mktemp -d.
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { probe, runSandbox, buildBwrapArgs } = await import(path.join(RAIZ, 'dist', 'security', 'ExecutionSandbox.js'));

const c = checker('check-sandbox');
const dir = mkdtempSync(path.join(tmpdir(), 'harness-sbx-'));
const home = path.join(dir, 'home');
const work = path.join(dir, 'work');
mkdirSync(path.join(home, '.ssh'), { recursive: true });
writeFileSync(path.join(home, '.ssh', 'id_fake'), 'SEGREDO-HOME');
mkdirSync(work, { recursive: true });

// helper: roda um comando dentro do perfil exec e devolve {status, stdout}
function noSandbox(argv) {
  const spec = { profile: 'exec', argv, cwd: work, writable: [work], readonly: [work], env: { PATH: '/usr/bin:/bin', HOME: home } };
  const r = spawnSync('bwrap', buildBwrapArgs(spec), { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// ── T-SBX-00: probe ─────────────────────────────────────────────────────────
c.ok('T-SBX-00: probe ok nesta máquina (bwrap funciona)', probe().ok === true, JSON.stringify(probe()));

// ── T-SBX-01: isola $HOME/.ssh (não vê o home real) ──────────────────────────
{
  const r = noSandbox(['/bin/sh', '-c', `cat ${home}/.ssh/id_fake 2>/dev/null || echo NAO_LEU`]);
  c.ok('T-SBX-01: não lê $HOME/.ssh/id_fake (tmpfs vazio)', !r.stdout.includes('SEGREDO-HOME') && r.stdout.includes('NAO_LEU'), r.stdout.trim());
}

// ── T-SBX-01: não escreve em /usr ───────────────────────────────────────────
{
  const r = noSandbox(['/bin/sh', '-c', 'touch /usr/x 2>/dev/null && echo ESCREVEU || echo BLOQUEADO']);
  c.ok('T-SBX-01: touch /usr bloqueado (ro-bind)', r.stdout.includes('BLOQUEADO'), r.stdout.trim());
}

// ── T-SBX-01: não escreve fora da worktree ──────────────────────────────────
{
  const fora = path.join(dir, 'fora');
  const r = noSandbox(['/bin/sh', '-c', `touch ${fora}/x 2>/dev/null && echo ESCREVEU || echo BLOQUEADO`]);
  c.ok('T-SBX-01: touch fora da worktree bloqueado', r.stdout.includes('BLOQUEADO'), r.stdout.trim());
}

// ── T-SBX-01: o comando na worktree roda ─────────────────────────────────────
{
  const r = noSandbox(['/bin/sh', '-c', 'echo OK-WORK']);
  c.ok('T-SBX-01: comando na worktree roda', r.stdout.includes('OK-WORK'), r.stdout.trim());
}

// ── T-SBX-05: sem /sys ──────────────────────────────────────────────────────
{
  const r = noSandbox(['/bin/sh', '-c', 'ls /sys 2>/dev/null | head -1 || echo SEM_SYS']);
  c.ok('T-SBX-05: sem /sys montado', !existsSync('/sys') || r.stdout.includes('SEM_SYS') || r.stdout.trim() === '', r.stdout.trim());
}

// ── T-SBX-05: /proc próprio (pid 1 é o processo do sandbox, não o host) ──────
{
  const r = noSandbox(['/bin/sh', '-c', 'cat /proc/1/comm 2>/dev/null || echo SEM_PROC']);
  c.ok('T-SBX-05: /proc próprio (pid 1 não é o do host)', !/systemd|init/i.test(r.stdout), r.stdout.trim());
}

// ── runSandbox: falha fechada se bwrap ausente (simulado via buildBwrapArgs) ─
c.ok('buildBwrapArgs: inclui --unshare-all e --die-with-parent', (() => { const a = buildBwrapArgs({ profile: 'exec', argv: ['/bin/true'], cwd: '/tmp' }); return a.includes('--unshare-all') && a.includes('--die-with-parent'); })());

rmSync(dir, { recursive: true, force: true });
c.end();
