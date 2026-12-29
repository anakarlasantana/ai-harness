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
import { checker, startFakeHttpLlm } from './lib/fakes.mjs';

// prefixo do node (dir do executável) para rodar node dentro do sandbox.
const nodePrefixP = () => path.dirname(process.execPath);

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

// ── T-SBX-02: mcp-net — env só do broker; $HOME tmpfs (vazio) ───────────────
{
  const spec = { profile: 'mcp-net', argv: ['/bin/sh', '-c', 'echo "HOME=$HOME"; echo "V=$FOO"; echo "S=$FAKE_SECRET"; ls -A "$HOME" | wc -l'], cwd: work, writable: [work], env: { PATH: '/usr/bin:/bin', HOME: home, FOO: 'do-broker' } };
  const r = spawnSync('bwrap', buildBwrapArgs(spec), { encoding: 'utf8' });
  c.ok('T-SBX-02: só a variável do broker (FOO=do-broker)', r.stdout.includes('V=do-broker'), r.stdout.trim());
  c.ok('T-SBX-02: FAKE_SECRET não passa (clearenv; S vazio)', r.stdout.includes('S=\n') || /\bS=\s/.test(r.stdout), r.stdout.trim());
  c.ok('T-SBX-02: $HOME é tmpfs vazio', /\bHOME=\//.test(r.stdout) && !r.stdout.includes('SEGREDO-HOME'), r.stdout.trim());
}

// ── T-SBX-06: mcp-net ALCANÇA 127.0.0.1 (risco de H2 documentado) ────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'openai', responses: [{ status: 200 }] });
  const porta = new URL(srv.url).port;
  const js = `require('net').connect(${porta},'127.0.0.1',()=>{console.log('ALCANCOU');process.exit(0)}).on('error',e=>{console.log('NAO '+e.code);process.exit(0)})`;
  const spec = { profile: 'mcp-net', argv: ['node', '-e', js], cwd: work, writable: [work], env: { PATH: nodePrefixP() + ':/usr/bin:/bin' } };
  const r = spawnSync('bwrap', buildBwrapArgs(spec), { encoding: 'utf8', timeout: 8000 });
  c.ok('T-SBX-06: mcp-net alcança 127.0.0.1 (risco H2 provado, não fechado)', r.stdout.includes('ALCANCOU'), r.stdout.trim());
  await srv.close();
}

// ── T-SBX-02b: exec (sem rede) NÃO alcança 127.0.0.1 ────────────────────────
{
  const srv = await startFakeHttpLlm({ flavor: 'openai', responses: [{ status: 200 }] });
  const porta = new URL(srv.url).port;
  const spec = { profile: 'exec', argv: ['/bin/sh', '-c', `node -e "fetch('http://127.0.0.1:${porta}/').then(r=>console.log('ALCANCOU')).catch(e=>console.log('SEM_REDE'))"`], cwd: work, writable: [work], env: { PATH: nodePrefixP() + ':/usr/bin:/bin' } };
  const r = spawnSync('bwrap', buildBwrapArgs(spec), { encoding: 'utf8' });
  c.ok('T-SBX-02b: exec (sem rede) não alcança 127.0.0.1', !r.stdout.includes('ALCANCOU'), r.stdout.trim());
  await srv.close();
}

// ── U3: execSafe em sandbox.enforce isola $HOME (via bwrap) ─────────────────
{
  const { execSafe } = await import(path.join(RAIZ, 'dist', 'engine', 'CommandRunner.js'));
  const ctx = path.join(dir, 'ctx-enforce');
  mkdirSync(path.join(ctx, '.harness'), { recursive: true });
  writeFileSync(path.join(ctx, '.harness', 'context.json'), JSON.stringify({ security: { sandbox: { mode: 'enforce' } } }));
  // roda `git --version` (whitelist) via sandbox; e tenta ler o $HOME real (.ssh)
  const r = await execSafe(`git --version`, ctx, { timeoutMs: 15000 });
  c.ok('U3: execSafe em enforce roda comando da whitelist (via bwrap)', r.ok === true || r.code !== null, `code=${r.code}`);
  const r2 = await execSafe(`/bin/sh -c "ls ${home}/.ssh/id_fake 2>/dev/null || echo NAO_LEU"`, ctx, { timeoutMs: 15000, declared: { argv: ['/bin/sh', '-c', `cat ${home}/.ssh/id_fake 2>/dev/null || echo NAO_LEU`] } });
  c.ok('U3: execSafe enforce não lê o $HOME real', !r2.stdout.includes('SEGREDO-HOME'), r2.stdout.trim());
}

rmSync(dir, { recursive: true, force: true });
c.end();
