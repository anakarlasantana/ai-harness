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

rmSync(ws, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
c.end();
