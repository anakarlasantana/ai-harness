#!/usr/bin/env node
/**
 * check-checkpoint-manager.mjs — PHASE-03 U9: rollback por tarefa.
 * P-10: rollback da tarefa 2 de 3 — 1 e 3 preservadas; a árvore do usuário
 * fica intocada (hash antes/depois). Antes da integração: remove worktree + branch.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';
function gitEnvClean() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }


const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WorkspaceManager, userTreeHash } = await import(path.join(RAIZ, 'dist', 'runtime', 'WorkspaceManager.js'));
const { CheckpointManager } = await import(path.join(RAIZ, 'dist', 'runtime', 'CheckpointManager.js'));

const c = checker('check-checkpoint-manager');
const home = mkdtempSync(path.join(tmpdir(), 'harness-ckpt-home-'));
const root = mkdtempSync(path.join(tmpdir(), 'harness-ckpt-'));

const repo = path.join(root, 'repo');
mkdirSync(repo, { recursive: true });
const g = (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: gitEnvClean() });
g(['init', '-q']);
g(['config', 'user.email', 't@t']);
g(['config', 'user.name', 't']);
writeFileSync(path.join(repo, 'base.txt'), 'base\n');
g(['add', '.']);
g(['commit', '-q', '-m', 'base']);

const wm = new WorkspaceManager('proj', 'trace1', home);
const ck = new CheckpointManager('proj', 'trace1', home);
wm.createIntegrationBranch(repo);

const w1 = wm.prepare(repo, 'T-1');
const w2 = wm.prepare(repo, 'T-2');
const w3 = wm.prepare(repo, 'T-3');
c.ok('3 worktrees criadas', w1.ok && w2.ok && w3.ok, `${w1.ok}/${w2.ok}/${w3.ok}`);

// escrita nas 3 (a árvore do usuário fica intocada)
writeFileSync(path.join(w1.dir, 'a.txt'), '1\n');
writeFileSync(path.join(w2.dir, 'b.txt'), '2\n');
writeFileSync(path.join(w3.dir, 'c.txt'), '3\n');
const hashUser = userTreeHash(repo);

// P-10: rollback da tarefa 2 de 3 (antes da integração → remove worktree+branch)
const r = ck.rollbackTask(repo, 'T-2', false);
c.ok('P-10: rollback da tarefa 2 remove a worktree', r.ok && r.action === 'worktree_removed' && !existsSync(w2.dir), JSON.stringify(r));
c.ok('P-10: worktrees 1 e 3 preservadas', existsSync(w1.dir) && existsSync(w3.dir));
c.ok('P-10: branch da tarefa 2 removida', !g(['branch', '--list', 'harness/trace1/T-2']).trim().includes('T-2'));
c.ok('P-10: branches 1 e 3 preservadas', g(['branch', '--list', 'harness/trace1/T-1']).includes('T-1') && g(['branch', '--list', 'harness/trace1/T-3']).includes('T-3'));
c.ok('P-10: árvore do usuário intocada (hash igual)', userTreeHash(repo) === hashUser);

// rollback de tarefa que não está integrada e já não tem branch → nothing/ok
const r2 = ck.rollbackTask(repo, 'T-9', false);
c.ok('rollback de tarefa inexistente não explode', r2.ok === true, JSON.stringify(r2));

rmSync(home, { recursive: true, force: true });
rmSync(root, { recursive: true, force: true });
c.end();
