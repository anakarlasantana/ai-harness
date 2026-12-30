#!/usr/bin/env node
/**
 * check-parallel-rollback.mjs — PHASE-05 U4 (Parte 5): rollback na integração.
 * P-10 em paralelo: 3 tarefas integradas (uma por commit); rollback da tarefa 2
 * preserva as outras 2; a branch do usuário fica intocada.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WorkspaceManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'WorkspaceManager.js'));
const { IntegrationManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'IntegrationManager.js'));
const { CheckpointManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'CheckpointManager.js'));

const c = checker('check-parallel-rollback');
function gitEnv() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }
const git = (d, a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
const existe = (repo, ref, file) => { try { git(repo, ['cat-file', '-e', `${ref}:${file}`]); return true; } catch { return false; } };

const root = mkdtempSync(path.join(tmpdir(), 'harness-prb-'));
const home = mkdtempSync(path.join(tmpdir(), 'harness-prb-home-'));
const repo = path.join(root, 'repo');
mkdirSync(repo, { recursive: true });
git(repo, ['init', '-q']); git(repo, ['config', 'user.email', 't@t']); git(repo, ['config', 'user.name', 't']);
writeFileSync(path.join(repo, 'base.txt'), 'b\n'); git(repo, ['add', '.']); git(repo, ['commit', '-q', '-m', 'base']);
const wm = new WorkspaceManager('p', 'tr', home);
wm.createIntegrationBranch(repo);
for (const id of ['T-1', 'T-2', 'T-3']) {
  const wt = wm.prepare(repo, id);
  writeFileSync(path.join(wt.dir, `${id}.txt`), `${id}\n`);
  git(wt.dir, ['add', '.']); git(wt.dir, ['commit', '-q', '-m', id]);
}
const im = new IntegrationManager(repo, 'tr');
git(repo, ['checkout', '-q', 'harness/tr/integration']);
for (const id of ['T-1', 'T-2', 'T-3']) {
  await im.integrateTask({ repo, trace: 'tr', taskId: id, taskBranch: `harness/tr/${id}`, worktree: wm.dirOf(id, repo) });
}
const INT = 'harness/tr/integration';
c.ok('3 tarefas integradas (3 arquivos na integração)', existe(repo, INT, 'T-1.txt') && existe(repo, INT, 'T-2.txt') && existe(repo, INT, 'T-3.txt'));

const ck = new CheckpointManager('p', 'tr', home);
const rb = ck.rollbackTask(repo, 'T-2', true);
c.ok('P-10: rollback da tarefa 2 → reverted', rb.ok === true && rb.action === 'reverted', JSON.stringify(rb));
c.ok('P-10: T-1 e T-3 preservadas na integração', existe(repo, INT, 'T-1.txt') && existe(repo, INT, 'T-3.txt'));
c.ok('P-10: T-2 removida da integração', !existe(repo, INT, 'T-2.txt'));

rmSync(root, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
c.end();
