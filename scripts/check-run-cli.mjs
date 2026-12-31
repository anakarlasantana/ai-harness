#!/usr/bin/env node
/**
 * check-run-cli.mjs — PHASE-03 U8: comandos `ai run`.
 * Usa a fixture de spec com tarefas.md e HARNESS_HOME temporário.
 * `ai run start` cria o grafo; `ai run status --json` lista; `rollback`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(RAIZ, 'dist', 'index.js');
const c = checker('check-run-cli');

const ws = mkdtempSync(path.join(tmpdir(), 'harness-runci-'));
const home = mkdtempSync(path.join(tmpdir(), 'harness-runhome-'));
const spec = path.join(ws, 'spec', 'RUN-1-demo');
mkdirSync(spec, { recursive: true });
writeFileSync(path.join(spec, 'tarefas.md'), [
  '- **T-1** · escopo: `src/**` · fronteira: produto · cobre: CA-1 · wave: 1',
  '- **T-2** · escopo: `e2e/**` · fronteira: teste · cobre: CA-1 · wave: 2 (depende T-1)',
].join('\n'));

function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [BIN, ...args], { cwd: ws, encoding: 'utf8', env: { ...process.env, HARNESS_HOME: home }, timeout: 30_000 });
    return { ok: true, stdout, stderr: '' };
  } catch (err) {
    return { ok: false, stdout: err.stdout ?? '', stderr: err.stderr ?? '', status: err.status };
  }
}

const start = run(['run', 'start', 'trace-x', 'RUN-1', '--supervisor', 'auto', '--parallel', '3', '--json']);
c.ok('ai run start: exit 0 e JSON com tasks + triagem', start.ok && /"tasks":\s*2/.test(start.stdout) && /"triage"/.test(start.stdout), `${start.stdout.slice(0, 120)} ${start.stderr.slice(0, 80)}`);

const graphFp = path.join(home, 'runs', path.basename(ws), 'trace-x', 'graph.json');
c.ok('ai run start: graph.json criado', existsSync(graphFp), graphFp);
const runJson = path.join(home, 'runs', path.basename(ws), 'trace-x', 'run.json');
c.ok('ai run start --parallel 3: run.json com maxParallel=3', existsSync(runJson) && JSON.parse(readFileSync(runJson, 'utf8')).maxParallel === 3, existsSync(runJson) ? readFileSync(runJson, 'utf8') : 'ausente');

const status = run(['run', 'status', 'trace-x', '--json']);
c.ok('ai run status --json: lista as tarefas', status.ok && /"id":\s*"T-1"/.test(status.stdout) && /"id":\s*"T-2"/.test(status.stdout), status.stdout.slice(0, 160));

const rb = run(['run', 'rollback', 'trace-x', 'T-1', '--json']);
c.ok('ai run rollback: rolled_back (ou estado não permite)', rb.ok && /"rolled"/.test(rb.stdout), rb.stdout.slice(0, 120));

// ── R4 (H7): `agents.limits` do contrato vale no `run start` ─────────────────
{
  mkdirSync(path.join(ws, '.harness'), { recursive: true });
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ agents: { limits: { maxParallel: 2, maxAttemptsPerTask: 5 } } }));
  const lim = path.join(ws, 'spec', 'LIM-1-demo');
  mkdirSync(lim, { recursive: true });
  writeFileSync(path.join(lim, 'tarefas.md'), '- **T-1** · escopo: `src/**` · fronteira: produto · cobre: CA-1 · wave: 1\n');
  const st = run(['run', 'start', 'tr-lim', 'LIM-1', '--json']);
  const rj = path.join(home, 'runs', path.basename(ws), 'tr-lim', 'run.json');
  c.ok('H7: `run start` sem --parallel usa agents.limits.maxParallel', st.ok && existsSync(rj) && JSON.parse(readFileSync(rj, 'utf8')).maxParallel === 2, existsSync(rj) ? readFileSync(rj, 'utf8').slice(0, 140) : 'sem run.json');
  const gj = path.join(home, 'runs', path.basename(ws), 'tr-lim', 'graph.json');
  const mt = existsSync(gj) ? JSON.parse(readFileSync(gj, 'utf8')).tasks[0]?.maxAttempts : undefined;
  c.ok('H7: maxAttemptsPerTask do contrato vale no grafo', mt === 5, String(mt));
}

// ── R5: repo por tarefa do cabeçalho de seção (tasks.md do IN) no `run start` ─
{
  const multi = path.join(ws, 'spec', 'MULTI-1-demo');
  mkdirSync(multi, { recursive: true });
  writeFileSync(
    path.join(multi, 'tasks.md'),
    [
      '# Tasks — MULTI-1',
      '',
      '## Backend — task 1 · repo `sin.backend`',
      '',
      '- [ ] **T-1 · Endpoint** — cria a rota.',
      '',
      '## Frontend — task 2 · repo `sin.frontend`',
      '',
      '- [ ] **T-2 · Tela** — consome a rota.',
      '',
    ].join('\n'),
  );
  const st2 = run(['run', 'start', 'tr-multi', 'MULTI-1', '--json']);
  const g2 = path.join(home, 'runs', path.basename(ws), 'tr-multi', 'graph.json');
  const tasks2 = st2.ok && existsSync(g2) ? JSON.parse(readFileSync(g2, 'utf8')).tasks : [];
  c.ok(
    'R5: repo por tarefa (cabeçalho de seção) vira task.repos no grafo',
    tasks2.length === 2 && tasks2[0]?.repos?.[0] === 'sin.backend' && tasks2[1]?.repos?.[0] === 'sin.frontend',
    JSON.stringify(tasks2.map((t) => [t.id, t.repos])),
  );
}

rmSync(ws, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
c.end();
