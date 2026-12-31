#!/usr/bin/env node
/**
 * check-agentic-journey.mjs — a JORNADA e2e do loop agentic, determinística.
 *
 * POR QUE existe: os checks de capacidade provam as PEÇAS (task-runner,
 * verification-engine, consolidator, integration-manager...). Este prova o
 * LOOP inteiro pelo CLI, sem token:
 *
 *   ai run start <trace> <spec> --supervisor auto
 *     → grafo + branch de integração (harness/<trace>/integration)
 *   ai run step <trace> --runner cline   (Cline falso via CLINE_BIN)
 *     → worktree por tarefa → agente escreve no escopo → verificador (diff no
 *       escopo) → tarefa `done` → consolidated.json (allFinal)
 *   ai run status --json → estado das tarefas
 *
 * Prova também PAR-02: a branch/HEAD do usuário não é tocada.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const c = checker('check-agentic-journey');

function gitEnv() { const e = { ...process.env }; for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_PREFIX']) delete e[k]; return e; }
function git(dir, args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }

const work = mkdtempSync(path.join(tmpdir(), 'harness-journey-'));
const home = mkdtempSync(path.join(tmpdir(), 'harness-journey-home-'));
const repo = path.join(work, 'repo');
mkdirSync(path.join(repo, 'src'), { recursive: true });
git(repo, ['init', '-q']);
git(repo, ['config', 'user.email', 't@t']);
git(repo, ['config', 'user.name', 't']);
writeFileSync(path.join(repo, 'src', 'base.js'), 'export const base = 1;\n');
git(repo, ['add', '.']);
git(repo, ['commit', '-q', '-m', 'base']);
const headAntes = git(repo, ['rev-parse', 'HEAD']);

// Spec com 2 tarefas (a T-2 depende da T-1) e contrato mínimo do alvo.
const spec = path.join(repo, 'spec', 'JOURNEY-1-demo');
mkdirSync(spec, { recursive: true });
writeFileSync(path.join(spec, 'tarefas.md'), [
  '# Tasks — JOURNEY-1',
  '',
  '- **T-1** · escopo: `src/**` · fronteira: produto · cobre: CA-1 · wave: 1',
  '- **T-2** · escopo: `src/**` · fronteira: produto · cobre: CA-2 · wave: 2 (depende T-1)',
].join('\n'));
mkdirSync(path.join(repo, '.harness'), { recursive: true });
// O contrato declara o repo `.` (alvo de 1 repo): o `run start` cria a branch de
// integração quando `<cwd>/<repo>/.git` existe.
writeFileSync(path.join(repo, '.harness', 'context.json'), JSON.stringify({ repos: { '.': {} } }));

// `cline` falso: escreve um arquivo dentro do escopo (`src/`) na worktree e
// devolve o run_result no formato do Cline real. Sem modelo, sem token.
const fakeCline = path.join(work, 'cline-fake.mjs');
writeFileSync(fakeCline, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const prompt = args[args.length - 1] || '';
const m = /Tarefa (T-\\d+)/.exec(prompt);
const id = m ? m[1] : 'T-X';
const dir = path.join(process.cwd(), 'src');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, id + '.js'), 'export const feito = ' + JSON.stringify(id) + ';\\n');
process.stdout.write(JSON.stringify({ type: 'run_result', text: 'implementado ' + id, iterations: 1, durationMs: 5, usage: { inputTokens: 10, outputTokens: 2 } }) + '\\n');
process.exit(0);
`, 'utf8');
chmodSync(fakeCline, 0o755);

const env = {
  ...process.env,
  HARNESS_HOME: home,
  CLINE_BIN: fakeCline,
  HARNESS_PROVIDER: 'openai',
  HARNESS_BASE_URL: 'http://127.0.0.1:9',
  HARNESS_API_KEY: 'test-key',
};
function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8', env, timeout: 120_000 });
    return { ok: true, stdout, stderr: '' };
  } catch (err) {
    return { ok: false, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

// ── 1. ai run start: grafo + branch de integração ────────────────────────────
const start = run(['run', 'start', 'tr', 'JOURNEY-1', '--supervisor', 'auto', '--parallel', '1', '--json']);
c.ok('ai run start: exit 0 e grafo com 2 tarefas', start.ok && /"tasks":\s*2/.test(start.stdout), `${start.stdout.slice(0, 160)} ${start.stderr.slice(0, 120)}`);
const graphFp = path.join(home, 'runs', 'repo', 'tr', 'graph.json');
c.ok('ai run start: graph.json criado', existsSync(graphFp), graphFp);
let integraOk = false;
try { git(repo, ['rev-parse', '--verify', 'refs/heads/harness/tr/integration']); integraOk = true; } catch { /* sem branch */ }
c.ok('ai run start: branch de integração harness/tr/integration criada', integraOk);

// ── 2. ai run step --runner cline: executa as tarefas no worktree ────────────
const step = run(['run', 'step', 'tr', '--runner', 'cline', '--provider', 'openai', '--model', 'fake-model', '--json']);
c.ok('ai run step: exit 0', step.ok, `${step.stdout.slice(0, 200)} ${step.stderr.slice(0, 200)}`);

const g = JSON.parse(readFileSync(graphFp, 'utf8'));
const estados = g.tasks.map((t) => `${t.id}:${t.state}`).join(' ');
c.ok('ai run step: T-1 e T-2 terminaram done', g.tasks.every((t) => t.state === 'done'), estados);
c.ok('ai run step: a verificação registrou evidência por tarefa', g.tasks.every((t) => (t.evidence ?? []).length > 0), JSON.stringify(g.tasks.map((t) => (t.evidence ?? []).length)));

// o agente escreveu DENTRO do escopo, na worktree da tarefa
const wtT1 = path.join(home, 'worktrees', 'repo', 'tr', 'T-1', 'repo', 'src', 'T-1.js');
const wtT2 = path.join(home, 'worktrees', 'repo', 'tr', 'T-2', 'repo', 'src', 'T-2.js');
c.ok('worktree da T-1 tem o arquivo do escopo', existsSync(wtT1), wtT1);
c.ok('worktree da T-2 tem o arquivo do escopo', existsSync(wtT2), wtT2);

// ── 3. comprovar a conclusão: consolidated.json (allFinal) ───────────────────
const consFp = path.join(home, 'runs', 'repo', 'tr', 'consolidated.json');
c.ok('ai run step: consolidated.json gerado', existsSync(consFp), consFp);
if (existsSync(consFp)) {
  const rel = JSON.parse(readFileSync(consFp, 'utf8'));
  c.ok('consolidado: allFinal=true (todas as tarefas finais)', rel.allFinal === true, JSON.stringify({ allFinal: rel.allFinal, tasks: rel.tasks?.length }));
  c.ok('consolidado: uma entrada por tarefa com evidência', Array.isArray(rel.tasks) && rel.tasks.length === 2 && rel.tasks.every((t) => Array.isArray(t.evidence)), JSON.stringify(rel.tasks?.map((t) => t.id)));
}

// ── 4. ai run status: reflete o estado final ────────────────────────────────
const status = run(['run', 'status', 'tr', '--json']);
let st = {};
try { st = JSON.parse(status.stdout); } catch { /* não-JSON */ }
c.ok('ai run status: as 2 tarefas aparecem done', status.ok && Array.isArray(st.tasks) && st.tasks.length === 2 && st.tasks.every((t) => t.state === 'done'), status.stdout.slice(0, 200));

// ── 5. PAR-02: a branch/HEAD do usuário não foi tocada ──────────────────────
const headDepois = git(repo, ['rev-parse', 'HEAD']);
c.ok('PAR-02: HEAD do usuário intocado', headAntes === headDepois, `${headAntes.slice(0, 12)} vs ${headDepois.slice(0, 12)}`);

rmSync(work, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
c.end();
