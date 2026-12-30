#!/usr/bin/env node
/**
 * check-runner-cline.mjs — Opção A do 6.4: `--runner cline` delega a etapa que
 * ESCREVE (`code`/`simplify`) ao Cline CLI; `review`/`ship` ficam no provider.
 *
 * Prova com um `cline` falso (CLINE_BIN) — determinístico, 0 crédito:
 *  1. `runClineCli` lê `run_result` (texto, iterações, usage, durationMs);
 *  2. o prompt do runner fecha o escopo ("não leia fora do diretório");
 *  3. `ai build code --runner cline` chama o Cline (e o `runner` só vale em code/simplify);
 *  4. `ai build review --runner cline` NÃO delega ao Cline (julgamento no harness).
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const c = checker('check-runner-cline');

const work = mkdtempSync(path.join(tmpdir(), 'harness-runner-cline-'));
const home = mkdtempSync(path.join(tmpdir(), 'harness-runner-home-'));
const callsFile = path.join(work, 'cline-calls.log');

// `cline` falso: emite o JSONL que o Cline real emite (run_result + usage) e
// registra o prompt em callsFile para provar que o runner delegou.
const fakeCline = path.join(work, 'cline-falso.mjs');
writeFileSync(
  fakeCline,
  `#!/usr/bin/env node
import fs from 'node:fs';
const prompt = process.argv[process.argv.length - 1] || '';
fs.appendFileSync(${JSON.stringify(callsFile)}, prompt + '\\n===SEP===\\n');
process.stdout.write(JSON.stringify({ type: 'run_result', text: 'feito pelo cline', iterations: 3, durationMs: 1234, usage: { inputTokens: 100, outputTokens: 20, totalCost: 0.01 } }) + '\\n');
process.exit(0);
`,
  'utf8',
);
chmodSync(fakeCline, 0o755);
// O `runClineCli` no mesmo processo é redirecionado para o fake (seam CLINE_BIN).
process.env.CLINE_BIN = fakeCline;

// ── 1. runClineCli lê usage/durationMs do run_result ─────────────────────────
{
  const { runClineCli } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'ClineCliRuntime.js'));
  const r = await runClineCli('prompt qualquer', { cwd: work, trust: true, provider: 'openai', model: 'deepseek-flash' });
  c.ok('runClineCli: lê o texto do run_result', r.ok && r.text === 'feito pelo cline', JSON.stringify(r).slice(0, 120));
  c.ok('runClineCli: lê iterations', r.iterations === 3, String(r.iterations));
  c.ok('runClineCli: lê usage (tokens reais do provedor)', r.usage?.inputTokens === 100 && r.usage?.outputTokens === 20, JSON.stringify(r.usage));
  c.ok('runClineCli: lê durationMs', r.durationMs === 1234, String(r.durationMs));
}

// ── 2. prompt do runner fecha o escopo ───────────────────────────────────────
{
  writeFileSync(callsFile, '', 'utf8');
  const ws = path.join(work, 'ws');
  mkdirSync(path.join(ws, '.harness'), { recursive: true });
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ provider: 'openai' }), 'utf8');
  // Execução T-1 pré-criada (o `ai build code` exige o record em .harness/tasks).
  mkdirSync(path.join(ws, '.harness', 'tasks'), { recursive: true });
  writeFileSync(
    path.join(ws, '.harness', 'tasks', 'T-1.json'),
    JSON.stringify({
      id: 'T-1', status: 'planned', description: 'T-1', architectureDecision: '',
      filesChanged: [], qaFeedbackHistory: [], executionTrace: [], testRuns: [], cost: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }),
    'utf8',
  );

  // O buildSession resolve o provider (mesmo sem chamar o modelo no caminho Cline);
  // um endpoint HTTP dummy evita o fallback para o Kiro/SSO.
  const env = { ...process.env, HARNESS_HOME: home, CLINE_BIN: fakeCline, HARNESS_OFFLINE: '1', HARNESS_BASE_URL: 'http://127.0.0.1:9', HARNESS_API_KEY: 'test-key' };
  let out = '';
  try {
    out = execFileSync(process.execPath, [CLI, 'build', 'code', 'T-1', 'implemente o CA-1', '--sem-spec', '--runner', 'cline', '--provider', 'openai', '--model', 'deepseek-flash'], {
      cwd: ws, env, encoding: 'utf8', timeout: 60_000,
    });
  } catch (err) {
    out = `${err.stdout ?? ''} ${err.stderr ?? ''}`;
  }
  c.ok('ai build code --runner cline: delegou ao Cline (o fake foi chamado)', existsSync(callsFile) && readFileSync(callsFile, 'utf8').includes('implemente o CA-1'), out.slice(0, 200));
  const prompt = readFileSync(callsFile, 'utf8');
  c.ok('prompt do Cline fecha o escopo ("não abra arquivos de outros repositórios")', /Não abra arquivos/.test(prompt) && /Diretório de trabalho \(raiz\)/.test(prompt), prompt.slice(0, 200));
  c.ok('prompt do Cline traz a orientação (AgentOrientation)', /repo_map/.test(prompt), prompt.slice(0, 120));
}

// ── 3. review com --runner cline NÃO delega ao Cline ─────────────────────────
{
  writeFileSync(callsFile, '', 'utf8');
  const ws = path.join(work, 'ws2');
  mkdirSync(path.join(ws, '.harness'), { recursive: true });
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ provider: 'openai' }), 'utf8');
  let out = '';
  try {
    out = execFileSync(process.execPath, [CLI, 'build', 'review', 'T-1', '--runner', 'cline', '--provider', 'openai', '--model', 'deepseek-flash', '--dry-run'], {
      cwd: ws, env: { ...process.env, HARNESS_HOME: home, CLINE_BIN: fakeCline, HARNESS_OFFLINE: '1', HARNESS_BASE_URL: 'http://127.0.0.1:9', HARNESS_API_KEY: 'test-key' }, encoding: 'utf8', timeout: 60_000,
    });
  } catch (err) {
    out = `${err.stdout ?? ''} ${err.stderr ?? ''}`;
  }
  const clined = existsSync(callsFile) && readFileSync(callsFile, 'utf8').trim().length > 0;
  c.ok('review com --runner cline: NÃO chama o Cline (julgamento fica no harness)', !clined, out.slice(0, 200));
  c.ok('review com --runner cline: o harness roda o stage (DRY-RUN stage=review)', /DRY-RUN\] stage=review/.test(out), out.slice(0, 200));
}

rmSync(work, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
c.end();
