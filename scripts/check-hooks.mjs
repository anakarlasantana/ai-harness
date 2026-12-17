#!/usr/bin/env node
/**
 * check-hooks.mjs — o acionamento do harness pela sessão do chat (cross-tool).
 *
 * Prova:
 *  1. `umbrella sync --emit` gera os adaptadores de hook dos provedores com
 *     hook (Cline, Kiro, Claude) + o adaptador canônico `.harness/hook.mjs`;
 *  2. provedor SEM mecanismo de hook (cursor) aparece em `semHook`, não reprova;
 *  3. `umbrella check` reprova se faltar um adaptador (mutação negativa);
 *  4. merge do settings do Claude preserva hooks de outro dono e é idempotente;
 *  5. `ai ops hook` normaliza os eventos dos 3 formatos de payload;
 *  6. `ai ops hook` SEM `.harness/` sai 0 e não escreve nada;
 *  7. `ai ops hook` COM `.harness/` grava uma linha em events.jsonl com squad=chat.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');

// O `ai ops hook session_start` não deve disparar dashboard real no teste.
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const runCli = (args, opts = {}) => {
  try {
    const r = execFileSync(process.execPath, [CLI, ...args], { cwd: opts.cwd ?? RAIZ, stdio: 'pipe', input: opts.input ?? '' });
    return { status: 0, stdout: r.toString() };
  } catch (err) {
    return { status: err.status ?? 1, stdout: (err.stdout ?? '').toString(), stderr: (err.stderr ?? '').toString() };
  }
};

// workspace com .harness/ e os 4 provedores (1 deles sem hook: cursor)
const ws = mkdtempSync(path.join(tmpdir(), 'harness-hooks-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, umbrella: { enabled: true, providers: ['cline', 'kiro', 'claude', 'cursor'] } }),
  'utf8',
);

// 1. sync --emit gera regra + adaptadores de hook
ok('sync --emit roda', runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws }).status === 0);
ok('gerou o adaptador canônico .harness/hook.mjs', existsSync(path.join(ws, '.harness', 'hook.mjs')));
for (const nome of ['TaskStart', 'UserPromptSubmit', 'TaskComplete']) {
  ok(`gerou .clinerules/hooks/${nome}`, existsSync(path.join(ws, '.clinerules', 'hooks', nome)));
}
ok('gerou .kiro/hooks/harness-sessao.json', existsSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.json')));
ok('gerou .kiro/hooks/harness-sessao.sh', existsSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.sh')));
ok('gerou .claude/settings.json com hooks', existsSync(path.join(ws, '.claude', 'settings.json')));
ok('hook do Cline é executável', (statSync(path.join(ws, '.clinerules', 'hooks', 'TaskStart')).mode & 0o111) !== 0);

// 2. provedor sem hook: reportado, não reprovado
const syncJson = JSON.parse(runCli(['ops', 'umbrella', 'sync', '--json'], { cwd: ws }).stdout || '{}');
ok('cursor aparece em semHook (sem mecanismo de hook)', (syncJson.semHook ?? []).includes('cursor'));
ok('check passa com provedor sem hook', runCli(['ops', 'umbrella', 'check'], { cwd: ws }).status === 0);

// 3. mutação negativa: apagar um adaptador reprova
rmSync(path.join(ws, '.clinerules', 'hooks', 'UserPromptSubmit'));
ok('adaptador de hook ausente reprova', runCli(['ops', 'umbrella', 'check'], { cwd: ws }).status === 1);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('re-sync restaura o adaptador', existsSync(path.join(ws, '.clinerules', 'hooks', 'UserPromptSubmit')));

// 4. merge no settings do Claude preserva hooks de outro dono e é idempotente
const settingsPath = path.join(ws, '.claude', 'settings.json');
const antes = JSON.parse(readFileSync(settingsPath, 'utf8'));
antes.permissions = { allow: ['Bash(ls)'] };
antes.hooks = { ...(antes.hooks ?? {}), PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo outro-dono', timeout: 5 }] }] };
writeFileSync(settingsPath, JSON.stringify(antes, null, 2), 'utf8');
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
const depois = JSON.parse(readFileSync(settingsPath, 'utf8'));
ok('merge guarda permissions de outro dono', JSON.stringify(depois.permissions) === '{"allow":["Bash(ls)"]}');
ok('merge guarda hook PreToolUse de outro dono', JSON.stringify(depois.hooks.PreToolUse ?? []).includes('echo outro-dono'));
ok('merge não duplica SessionStart em 2 syncs', (depois.hooks.SessionStart ?? []).length === 1);
ok('Claude usa o adaptador canônico no comando', JSON.stringify(depois.hooks.SessionStart ?? []).includes('.harness/hook.mjs'));

// 5. normalizarEvento: payloads dos 3 formatos (via `--json`)
const caso = (evento, payload) => {
  const r = runCli(['ops', 'hook', evento, '--cwd', ws, '--json'], { cwd: ws, input: payload ? JSON.stringify(payload) : '' });
  return r.status === 0 ? JSON.parse(r.stdout || '{}') : { erro: r.status };
};
ok('Cline prompt_submit → user_prompt_submit', caso('', { hookName: 'prompt_submit' }).evento === 'user_prompt_submit');
ok('Claude UserPromptSubmit → user_prompt_submit', caso('', { hook_event_name: 'UserPromptSubmit' }).evento === 'user_prompt_submit');
ok('Kiro SessionStart → session_start', caso('', { trigger: 'SessionStart' }).evento === 'session_start');
ok('Cline TaskStart → session_start', caso('TaskStart').evento === 'session_start');

// 6. sem .harness/ → sai 0 e não escreve nada
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-hooks2-'));
const rSem = runCli(['ops', 'hook', 'session_start', '--cwd', ws2], { cwd: ws2 });
ok('sem .harness/: hook sai 0', rSem.status === 0);
ok('sem .harness/: nenhum arquivo criado', !existsSync(path.join(ws2, '.harness')));
rmSync(ws2, { recursive: true, force: true });

// 7. com .harness/ → grava linha nova em events.jsonl com squad=chat
const eventsPath = path.join(ws, '.harness', 'logs', 'events.jsonl');
rmSync(eventsPath, { force: true });
const rOk = runCli(['ops', 'hook', 'user_prompt_submit', '--cwd', ws], { cwd: ws });
ok('hook com .harness/ sai 0', rOk.status === 0);
ok('events.jsonl criado', existsSync(eventsPath));
const linhas = existsSync(eventsPath) ? readFileSync(eventsPath, 'utf8').trim().split('\n').filter(Boolean) : [];
ok('1 evento gravado', linhas.length === 1);
const ev = linhas[0] ? JSON.parse(linhas[0]) : {};
ok('evento tem squad=chat', ev.squad === 'chat');
ok('evento tem phase=thinking (prompt)', ev.phase === 'thinking');
runCli(['ops', 'hook', 'user_prompt_submit', '--cwd', ws], { cwd: ws });
ok('2º call grava 2ª linha', readFileSync(eventsPath, 'utf8').trim().split('\n').filter(Boolean).length === 2);

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-hooks: tudo ok');
  process.exit(0);
}
console.error('  FAIL hooks:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
