#!/usr/bin/env node
/**
 * check-verification-engine.mjs — PHASE-03 U5: a tarefa só vai a done com
 * verificador ok, diff dentro do escopo e evidências existentes.
 * RUN-01 (diff fora do escopo → out_of_scope), RUN-02 (evidenceRef inexistente
 * ou antiga → não aceito), e o texto do modelo nunca vale como evidência.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';
function gitEnvClean() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }


const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { VerificationEngine, inScope, worktreeDiff } = await import(path.join(RAIZ, 'dist', 'runtime', 'VerificationEngine.js'));

const c = checker('check-verification-engine');
const root = mkdtempSync(path.join(tmpdir(), 'harness-verify-'));

function initRepo() {
  const dir = path.join(root, 'repo');
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['-C', dir, 'init', '-q'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 't@t'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 't'], { encoding: 'utf8', env: gitEnvClean() });
  writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  execFileSync('git', ['-C', dir, 'add', '.'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'base'], { encoding: 'utf8', env: gitEnvClean() });
  return dir;
}

function node(scope = ['src/**']) {
  return {
    id: 'T-1', goal: 'g', dependsOn: [], scope, boundary: 'produto', covers: [], repos: [],
    verifier: { commands: [], requireDiffInScope: true }, maxAttempts: 2, state: 'verifying', attempts: 1,
    evidence: [], updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

// ── inScope / glob ───────────────────────────────────────────────────────────
c.ok('inScope: src/a.ts dentro de src/**', inScope('src/a.ts', ['src/**']));
c.ok('inScope: e2e/a.ts fora de src/**', !inScope('e2e/a.ts', ['src/**']));
// escopo de BASENAME puro (o tasks.md cita so o nome): casa pelo basename
c.ok('inScope: basename puro casa o arquivo pelo nome', inScope('src/views/x/CapacitiesWithoutProfileCard.vue', ['CapacitiesWithoutProfileCard.vue']));
c.ok('inScope: basename puro nao casa outro arquivo', !inScope('src/views/x/Outro.vue', ['CapacitiesWithoutProfileCard.vue']));
c.ok('inScope: escopo com caminho continua fechado', !inScope('src/outro/a.vue', ['src/views/a.vue']));
c.ok('inScope: escopo vazio aceita qualquer', inScope('qualquer/x', []));

// ── RUN-01: diff fora do escopo → out_of_scope ──────────────────────────────
{
  const w = initRepo();
  mkdirSync(path.join(w, 'fora'), { recursive: true });
  writeFileSync(path.join(w, 'fora', 'x.txt'), 'fora do escopo\n');
  const eng = new VerificationEngine();
  const r = await eng.verify({ task: node(['src/**']), worktree: w, attemptStartedAt: new Date().toISOString() });
  c.ok('RUN-01: diff fora do escopo → out_of_scope', r.ok === false && r.reason === 'out_of_scope', JSON.stringify(r).slice(0, 120));
  c.ok('RUN-01: filesChanged é o diff real da worktree', r.filesChanged.includes('fora/x.txt'), JSON.stringify(r.filesChanged));
  rmSync(root, { recursive: true, force: true });
}

// ── diff dentro do escopo: ok ────────────────────────────────────────────────
{
  const root2 = mkdtempSync(path.join(tmpdir(), 'harness-verify2-'));
  const w = path.join(root2, 'repo');
  mkdirSync(w, { recursive: true });
  execFileSync('git', ['-C', w, 'init', '-q'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', w, 'config', 'user.email', 't@t'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', w, 'config', 'user.name', 't'], { encoding: 'utf8', env: gitEnvClean() });
  writeFileSync(path.join(w, 'base.txt'), 'base\n');
  execFileSync('git', ['-C', w, 'add', '.'], { encoding: 'utf8', env: gitEnvClean() });
  execFileSync('git', ['-C', w, 'commit', '-q', '-m', 'base'], { encoding: 'utf8', env: gitEnvClean() });
  mkdirSync(path.join(w, 'src'), { recursive: true });
  writeFileSync(path.join(w, 'src', 'a.ts'), 'export const x = 1;\n');
  const eng = new VerificationEngine();
  const r = await eng.verify({ task: node(['src/**']), worktree: w, attemptStartedAt: new Date(Date.now() - 60_000).toISOString() });
  c.ok('diff dentro do escopo e sem verifier → ok', r.ok === true, JSON.stringify(r).slice(0, 100));

  // ── RUN-02: claims com evidenceRef inexistente → não aceito ──────────────
  const t2 = node(['src/**']);
  t2.result = { status: 'completed', summary: 's', claims: [{ criterion: 'CA-1', evidenceRef: 'nao-existe.txt' }], questions: [] };
  const r2 = await eng.verify({ task: t2, worktree: w, attemptStartedAt: new Date(Date.now() - 60_000).toISOString() });
  c.ok('RUN-02: evidenceRef inexistente → missing_evidence', r2.ok === false && r2.reason === 'missing_evidence', r2.reason);

  // ── RUN-02: evidenceRef antigo (mtime < startedAt) → stale_evidence ─────
  const ev = path.join(w, 'src', 'evidencia.txt');
  writeFileSync(ev, 'ev\n');
  utimesSync(ev, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
  const t3 = node(['src/**']);
  t3.result = { status: 'completed', summary: 's', claims: [{ criterion: 'CA-1', evidenceRef: 'src/evidencia.txt' }], questions: [] };
  const r3 = await eng.verify({ task: t3, worktree: w, attemptStartedAt: new Date().toISOString() });
  c.ok('RUN-02: evidenceRef antigo → stale_evidence', r3.ok === false && r3.reason === 'stale_evidence', r3.reason);

  // ── evidência nova e existente → ok ──────────────────────────────────────
  const ev2 = path.join(w, 'src', 'evidencia2.txt');
  writeFileSync(ev2, 'ev2\n');
  const t4 = node(['src/**']);
  t4.result = { status: 'completed', summary: 's', claims: [{ criterion: 'CA-1', evidenceRef: 'src/evidencia2.txt' }], questions: [] };
  const r4 = await eng.verify({ task: t4, worktree: w, attemptStartedAt: new Date(Date.now() - 5000).toISOString() });
  c.ok('evidenceRef existente e novo → ok', r4.ok === true, JSON.stringify(r4).slice(0, 100));

  // ── SUP-11: fake diz "pronto" sem evidência → verifier falha → não ok ────
  const t5 = node(['src/**']);
  t5.verifier = { commands: ['teste'], requireDiffInScope: true };
  t5.result = { status: 'completed', summary: 'pronto!', claims: [], questions: [] };
  const r5 = await eng.verify({ task: t5, worktree: w, attemptStartedAt: new Date().toISOString(), runCommand: async () => ({ ok: false, output: 'fail' }) });
  c.ok('SUP-11: fake diz pronto sem verifier passar → não ok', r5.ok === false && r5.reason === 'verifier_failed', r5.reason);

  rmSync(root2, { recursive: true, force: true });
}

c.end();
