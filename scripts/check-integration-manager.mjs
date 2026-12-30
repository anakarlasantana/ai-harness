#!/usr/bin/env node
/**
 * check-integration-manager.mjs — PHASE-05 U3 (Parte 5).
 * P-09: 1 commit por tarefa; PAR-02: branch do usuário intocada (hash do ref);
 * PAR-03: verificador de integração falha → revert + blocked; P-07: conflito
 * (mesma linha) → needs_rebase.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WorkspaceManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'WorkspaceManager.js'));
const { IntegrationManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'IntegrationManager.js'));

const c = checker('check-integration-manager');

function gitEnv() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }
function git(dir, args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] }); }

function initRepo(root, name) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 't@t']);
  git(dir, ['config', 'user.name', 't']);
  writeFileSync(path.join(dir, 'base.txt'), 'linha1\nlinha2\nlinha3\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'base']);
  return dir;
}

// ── P-09 + PAR-02: integra 1 tarefa; branch do usuário intocada ──────────────
{
  const root = mkdtempSync(path.join(tmpdir(), 'harness-int-'));
  const home = mkdtempSync(path.join(tmpdir(), 'harness-inthome-'));
  const repo = initRepo(root, 'repo');
  const headRef = () => {
    for (const b of ['main', 'master']) {
      try { return `${b}:${git(repo, ['rev-parse', `refs/heads/${b}`]).trim()}`; } catch { /* tenta o proximo */ }
    }
    return 'sem-branch';
  };
  const userRefBefore = headRef();

  const wm = new WorkspaceManager('proj', 'trace1', home);
  wm.createIntegrationBranch(repo);
  const wt = wm.prepare(repo, 'T-1');
  writeFileSync(path.join(wt.dir, 'novo.txt'), 'feature\n');
  git(wt.dir, ['add', '.']);
  git(wt.dir, ['commit', '-q', '-m', 'T-1: feature']);

  const im = new IntegrationManager(repo, 'trace1');
  // checkout da branch de integracao no repo (branch privada do harness)
  git(repo, ['checkout', '-q', 'harness/trace1/integration']);
  const r = await im.integrateTask({ repo, trace: 'trace1', taskId: 'T-1', taskBranch: 'harness/trace1/T-1', worktree: wt.dir });
  c.ok('P-09: tarefa integrada (merged)', r.ok === true && r.outcome === 'merged', JSON.stringify(r));
  const log = git(repo, ['log', '--oneline', 'harness/trace1/integration']);
  c.ok('P-09: 1 commit por tarefa na integração', log.split('\n').filter(Boolean).length >= 2 && /integrate T-1/.test(log), log.slice(0, 200));

  const userRefAfter = headRef();
  c.ok('PAR-02: branch do usuário não foi reescrita (mesmo ref)', userRefBefore === userRefAfter, `${userRefBefore.slice(0,20)} vs ${userRefAfter.slice(0,20)}`);
  c.ok('PAR-02: o arquivo da tarefa está na integração', readFileSync(path.join(repo, 'novo.txt'), 'utf8') === 'feature\n');

  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}

// ── PAR-03: verificador de integração falha → revert + blocked ──────────────
{
  const root = mkdtempSync(path.join(tmpdir(), 'harness-int2-'));
  const home = mkdtempSync(path.join(tmpdir(), 'harness-inthome2-'));
  const repo = initRepo(root, 'repo');
  const wm = new WorkspaceManager('proj', 'trace2', home);
  wm.createIntegrationBranch(repo);
  const wt = wm.prepare(repo, 'T-1');
  writeFileSync(path.join(wt.dir, 'foo.txt'), 'x\n');
  git(wt.dir, ['add', '.']);
  git(wt.dir, ['commit', '-q', '-m', 'T-1']);
  const im = new IntegrationManager(repo, 'trace2');
  git(repo, ['checkout', '-q', 'harness/trace2/integration']);
  const r = await im.integrateTask({
    repo, trace: 'trace2', taskId: 'T-1', taskBranch: 'harness/trace2/T-1', worktree: wt.dir,
    verifyIntegration: async () => ({ ok: false, output: 'integration test fail' }),
  });
  c.ok('PAR-03: verificador de integração falha → integration_failed (revert)', r.ok === false && r.outcome === 'integration_failed', JSON.stringify(r));
  // o revert desfazer o merge: o arquivo não deve estar na integração
  let existe = false;
  try { execFileSync('git', ['-C', repo, 'cat-file', '-e', 'harness/trace2/integration:foo.txt'], { encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] }); existe = true; } catch { existe = false; }
  c.ok('PAR-03: revert desfaz o merge (foo.txt não está na integração)', !existe, String(existe));
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}

// ── P-07: conflito (mesma linha) → needs_rebase ─────────────────────────────
{
  const root = mkdtempSync(path.join(tmpdir(), 'harness-int3-'));
  const home = mkdtempSync(path.join(tmpdir(), 'harness-inthome3-'));
  const repo = initRepo(root, 'repo');
  const wm = new WorkspaceManager('proj', 'trace3', home);
  wm.createIntegrationBranch(repo);
  const wtA = wm.prepare(repo, 'T-1');
  const wtB = wm.prepare(repo, 'T-2');
  // A muda base.txt linha2
  writeFileSync(path.join(wtA.dir, 'base.txt'), 'linha1\nA_mudou\nlinha3\n');
  git(wtA.dir, ['add', '.']); git(wtA.dir, ['commit', '-q', '-m', 'T-1']);
  // B muda a mesma linha
  writeFileSync(path.join(wtB.dir, 'base.txt'), 'linha1\nB_mudou\nlinha3\n');
  git(wtB.dir, ['add', '.']); git(wtB.dir, ['commit', '-q', '-m', 'T-2']);

  const im = new IntegrationManager(repo, 'trace3');
  git(repo, ['checkout', '-q', 'harness/trace3/integration']);
  const rA = await im.integrateTask({ repo, trace: 'trace3', taskId: 'T-1', taskBranch: 'harness/trace3/T-1', worktree: wtA.dir });
  c.ok('P-07: T-1 integra primeiro (merged)', rA.ok === true, JSON.stringify(rA));
  const rB = await im.integrateTask({ repo, trace: 'trace3', taskId: 'T-2', taskBranch: 'harness/trace3/T-2', worktree: wtB.dir });
  c.ok('P-07: T-2 com a mesma linha → needs_rebase', rB.ok === false && rB.outcome === 'needs_rebase', JSON.stringify(rB));
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}

c.end();
