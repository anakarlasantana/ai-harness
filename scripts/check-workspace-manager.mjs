#!/usr/bin/env node
/**
 * check-workspace-manager.mjs — PHASE-03 U4: worktree própria por tarefa.
 * P-08: a escrita do agente aparece só na worktree; git status do usuário
 * inalterado. P-11: árvore do usuário suja — arquivos não commitados ficam
 * byte a byte iguais. P-13: raiz sem `.git` com 2 repositórios → worktree por repo.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';
function gitEnvClean() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }


const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WorkspaceManager, userTreeHash } = await import(path.join(RAIZ, 'dist', 'runtime', 'WorkspaceManager.js'));

const c = checker('check-workspace-manager');
const home = mkdtempSync(path.join(tmpdir(), 'harness-ws-home-'));
const root = mkdtempSync(path.join(tmpdir(), 'harness-ws-'));

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnvClean() });
}
function initRepo(name) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 't@t']);
  git(dir, ['config', 'user.name', 't']);
  writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'base']);
  return dir;
}

// ── P-13: raiz sem .git, 2 repositórios → worktree por repositório ────────
const repoA = initRepo('repo-a');
const repoB = initRepo('repo-b');
const wm = new WorkspaceManager('proj', 'trace1', home);

c.ok('createIntegrationBranch cria a branch de integração', wm.createIntegrationBranch(repoA).ok && git(repoA, ['rev-parse', '--verify', 'refs/heads/harness/trace1/integration']).length > 0);

const pA = wm.prepare(repoA, 'T-1');
const pB = wm.prepare(repoB, 'T-1');
c.ok('P-13: worktree criada para cada repositório', pA.ok && pB.ok && existsSync(pA.dir) && existsSync(pB.dir), `${pA.ok}(${pA.reason ?? ''})/${pB.ok}(${pB.reason ?? ''})`);

// ── P-08: a escrita na worktree não toca a árvore do usuário ──────────────
const hashBefore = userTreeHash(repoA);
if (pA.ok) writeFileSync(path.join(pA.dir, 'novo.txt'), 'escrito pelo agente\n');
c.ok('P-08: escrita aparece na worktree da tarefa', existsSync(path.join(pA.dir, 'novo.txt')));
c.ok('P-08: git status do usuário inalterado (hash antes == depois)', userTreeHash(repoA) === hashBefore);
c.ok('P-08: o arquivo novo NÃO existe na árvore do usuário', !existsSync(path.join(repoA, 'novo.txt')));

// ── P-11: árvore suja do usuário fica byte a byte igual ────────────────────
{
  writeFileSync(path.join(repoA, 'acao.txt'), 'conteudo do usuario\n');
  const antes = readFileSync(path.join(repoA, 'acao.txt'), 'utf8');
  const hAntes = userTreeHash(repoA);
  const p2 = wm.prepare(repoA, 'T-2');
  c.ok('P-11: worktree criada mesmo com árvore suja', p2.ok && existsSync(p2.dir));
  c.ok('P-11: arquivo não commitado do usuário fica byte a byte igual', readFileSync(path.join(repoA, 'acao.txt'), 'utf8') === antes);
  c.ok('P-11: hash da árvore do usuário inalterado', userTreeHash(repoA) === hAntes);
  // o arquivo sujo NÃO foi copiado para a worktree
  c.ok('P-11: o arquivo sujo do usuário não vaza para a worktree', !existsSync(path.join(p2.dir, 'acao.txt')));
}

rmSync(home, { recursive: true, force: true });
rmSync(root, { recursive: true, force: true });
c.end();
