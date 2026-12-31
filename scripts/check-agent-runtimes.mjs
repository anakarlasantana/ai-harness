#!/usr/bin/env node
/**
 * check-agent-runtimes.mjs — PHASE-04 U3: runtimes de agente.
 * InProcessRuntime envolve o executor (mesmo resultado); IsolatedRuntime roda em
 * processo Node (sandbox); CliAgentRuntime executa o CLI que o ALVO declara em
 * `agents.cli` (genérico: cline, kiro-cli, claude, codex… — nada fixo no código).
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { InProcessRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'InProcessRuntime.js'));
const { IsolatedRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'IsolatedRuntime.js'));
const { CliAgentRuntime } = await import(path.join(RAIZ, 'dist', 'agents', 'runtimes', 'CliAgentRuntime.js'));

const c = checker('check-agent-runtimes');

const req = { agentId: 'a1', role: 'developer', taskId: 'T-1', goal: 'fazer', systemPrompt: 's', userTask: 'u' };

// ── InProcessRuntime: envolve o executor ──────────────────────────────────────
{
  const rt = new InProcessRuntime(async () => ({ finalText: 'resultado do agente' }));
  const r = await rt.run(req);
  c.ok('InProcessRuntime: devolve TaskResult completed', r.status === 'completed' && r.summary === 'resultado do agente', JSON.stringify(r));
  c.ok('InProcessRuntime: kind é in-process', rt.kind === 'in-process');
  const vazio = await new InProcessRuntime(async () => ({ finalText: '  ' })).run(req);
  c.ok('InProcessRuntime: texto vazio → failed', vazio.status === 'failed');
}

// ── IsolatedRuntime: processo Node (sandbox) ──────────────────────────────────
{
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-rt-'));
  const script = path.join(dir, 'child.mjs');
  writeFileSync(script, `process.stdout.write(JSON.stringify({ status: 'completed', summary: 'filho ok', claims: [], questions: [] }));\n`);
  const rt = new IsolatedRuntime({ bin: process.execPath, args: [script], cwd: dir });
  const r = await rt.run(req);
  c.ok('IsolatedRuntime: processo filho devolve TaskResult', r.status === 'completed' && r.summary === 'filho ok', JSON.stringify(r));
  c.ok('IsolatedRuntime: kind é isolated', rt.kind === 'isolated');
  rmSync(dir, { recursive: true, force: true });
}

// ── CliAgentRuntime: o CLI que o ALVO declara (`agents.cli`) — genérico ───────
{
  // CLI falso (script executável) no lugar de `cline`/`kiro-cli`/…: o runtime
  // não conhece binário nenhum — executa o que o contrato declara.
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-cli-rt-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  const cli = path.join(dir, 'cli-falso.mjs');
  writeFileSync(
    cli,
    "#!/usr/bin/env node\nprocess.stdout.write('feito: ' + process.argv.slice(2).join(' | ') + '\\n');\nprocess.exit(0);\n",
  );
  chmodSync(cli, 0o755);
  writeFileSync(
    path.join(dir, '.harness', 'context.json'),
    JSON.stringify({
      provider: 'openai',
      agents: { cli: { command: cli, args: ['--cwd', '{cwd}', '--model', '{model}', '--provider', '{provider}', '{prompt}'] } },
    }),
  );

  const rt = new CliAgentRuntime(dir);
  c.ok('CliAgentRuntime: kind é cli-agent', rt.kind === 'cli-agent');
  c.ok('CliAgentRuntime: lê `agents.cli` do contrato (sem binário fixo)', rt.config?.command === cli, JSON.stringify(rt.config));
  const args = rt.buildArgs({ ...req, cwd: dir, model: 'm1' });
  c.ok(
    'CliAgentRuntime: argv troca {cwd}/{model}/{provider}/{prompt}',
    args.includes(dir) && args.includes('m1') && args.includes('openai') && args.includes('s\n\nu'),
    args.join(' '),
  );
  const r = await rt.run({ ...req, cwd: dir, model: 'm1' });
  c.ok('CliAgentRuntime: executa o CLI declarado → completed', r.status === 'completed' && /feito:/.test(r.summary), JSON.stringify(r).slice(0, 120));
  rmSync(dir, { recursive: true, force: true });
}

// ── CliAgentRuntime: parser `cline-json` (run_result → texto) ────────────────
{
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-cli-json-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  const cli = path.join(dir, 'cli-json.mjs');
  writeFileSync(
    cli,
    "#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ type: 'run_result', text: 'resultado json', iterations: 2, usage: { inputTokens: 3, outputTokens: 4 } }) + '\\n');\nprocess.exit(0);\n",
  );
  chmodSync(cli, 0o755);
  writeFileSync(
    path.join(dir, '.harness', 'context.json'),
    JSON.stringify({ provider: 'openai', agents: { cli: { command: cli, args: ['{prompt}'], parser: 'cline-json' } } }),
  );
  const rt = new CliAgentRuntime(dir);
  const r = await rt.run({ ...req, cwd: dir });
  c.ok('CliAgentRuntime: parser cline-json lê o run_result', r.status === 'completed' && r.summary === 'resultado json', JSON.stringify(r).slice(0, 120));
  rmSync(dir, { recursive: true, force: true });
}

// ── CliAgentRuntime: timeout mata o CLI (e devolve failed) ───────────────────
{
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-cli-tmo-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  const cli = path.join(dir, 'cli-lento.mjs');
  writeFileSync(cli, "#!/usr/bin/env node\nsetTimeout(() => process.exit(0), 60000);\n");
  chmodSync(cli, 0o755);
  writeFileSync(
    path.join(dir, '.harness', 'context.json'),
    JSON.stringify({ provider: 'openai', agents: { cli: { command: cli, args: ['{prompt}'], timeoutMs: 400 } } }),
  );
  const rt = new CliAgentRuntime(dir);
  const r = await rt.run({ ...req, cwd: dir });
  c.ok('CliAgentRuntime: timeout → failed', r.status === 'failed' && /timeout/.test(r.summary), r.summary.slice(0, 60));
  rmSync(dir, { recursive: true, force: true });
}

// ── CliAgentRuntime SEM `agents.cli` no contrato → indisponível ──────────────
{
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-cli-off-'));
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  writeFileSync(path.join(dir, '.harness', 'context.json'), '{}');
  const rt = new CliAgentRuntime(dir);
  const r = await rt.run(req);
  c.ok('CliAgentRuntime: sem `agents.cli` → unavailableReason e failed', /agents\.cli/.test(rt.unavailableReason ?? '') && r.status === 'failed', (rt.unavailableReason ?? '').slice(0, 80));
  rmSync(dir, { recursive: true, force: true });
}

c.end();
