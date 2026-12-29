#!/usr/bin/env node
/**
 * check-prompt-authorization.mjs — a autorização nasce da frase do USUÁRIO (Kiro e Claude).
 *
 * Prova, com mutação negativa:
 *  1. a frase configurada concede o escopo, com prazo próprio por escopo;
 *  2. frases novas SOMAM aos escopos vigentes (não apagam) e escopo expirado cai;
 *  3. negação não concede; texto colado (`<pasted_content>`) não concede; revogação apaga;
 *  4. acento e maiúscula não importam;
 *  5. integração com o hook real nos dois provedores: Kiro CLI (`.prompt`), Kiro IDE
 *     (variável USER_PROMPT) e Claude (`.prompt`), e o ciclo completo
 *     frase → arquivo → guard libera → agente NÃO consegue regravar o arquivo;
 *  6. sem `authorization` no contrato nada é gravado (o motor não tem frase embutida).
 *
 * As frases abaixo são do "alvo" fictício do teste. 0 crédito; HARNESS_HOME temporário.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-promptauth-'));
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';
delete process.env.HARNESS_EVENT_SOURCE;
delete process.env.USER_PROMPT;

const { authorizationFromPrompt, stripPastedContent, normalizePrompt } = await import(path.join(RAIZ, 'dist', 'hooks', 'PromptAuthorization.js'));
const { GuardConfigSchema } = await import(path.join(RAIZ, 'dist', 'hooks', 'CommandGuard.js'));
const { parseAuthorizationFile, coversScope } = await import(path.join(RAIZ, 'dist', 'audit', 'AuthorizationFile.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const authorization = {
  minutes: 60,
  grants: [
    { scope: 'commit', phrases: ['autorizo\\s+(o\\s+)?commits?', 'autorizo\\s+commits?\\s+e\\s+push'] },
    { scope: 'push', phrases: ['autorizo\\s+(o\\s+)?push', 'autorizo\\s+commits?\\s+e\\s+push'] },
    { scope: 'remote', phrases: ['autorizo\\s+a?\\s*escrita'] },
  ],
  revoke: ['revog[oa]r?\\s+(a\\s+)?autoriza'],
  deny: ['(nao|sem|nunca)\\s+(te\\s+)?autoriz'],
  notice: 'Regra do alvo: só os arquivos da tarefa.',
};
const cfg = GuardConfigSchema.parse({ mode: 'block', authorization }).authorization;
const NOW = 1_800_000_000;
const de = (prompt, existing = '', now = NOW) => authorizationFromPrompt(prompt, cfg, existing, now);

// ── 1. concessão e prazo por escopo ───────────────────────────────────────
const r1 = de('autorizo commit');
const a1 = parseAuthorizationFile(r1.content);
ok('"autorizo commit" concede commit', r1.action === 'grant' && r1.granted.join() === 'commit');
ok('prazo = agora + minutos do contrato', a1?.untilByScope?.commit === NOW + 3600 && a1.until === NOW + 3600);
ok('o aviso cita o escopo e a regra do alvo', /autorizou explicitamente: commit/.test(r1.notice) && /só os arquivos da tarefa/.test(r1.notice));
const r1b = de('Autorizo COMMIT e push, por favor');
ok('uma frase com dois escopos concede os dois', r1b.granted.join() === 'commit,push', r1b.granted.join());
ok('acento e maiúscula não importam', de('AUTORIZO A ESCRITA no Azure').granted.join() === 'remote' && normalizePrompt('Ação NÃO') === 'acao nao');

// ── 2. soma, expiração ────────────────────────────────────────────────────
const soma = de('autorizo push', r1.content, NOW + 600);
const aS = parseAuthorizationFile(soma.content);
ok('frase nova SOMA ao escopo vigente', aS?.scopes.join() === 'commit,push', aS?.scopes.join());
ok('o escopo antigo mantém o prazo que tinha', aS?.untilByScope?.commit === NOW + 3600 && aS?.untilByScope?.push === NOW + 600 + 3600);
ok('o aviso lista os vigentes', /Vigentes agora: commit até \d\d:\d\d, push até \d\d:\d\d/.test(soma.notice), soma.notice);
const expirado = de('autorizo push', r1.content, NOW + 3601);
const aE = parseAuthorizationFile(expirado.content);
ok('escopo expirado cai quando chega frase nova', aE?.scopes.join() === 'push', aE?.scopes.join());
ok('coversScope respeita o prazo de cada escopo', coversScope(aS, 'commit', NOW + 3000) && !coversScope(aS, 'commit', NOW + 3700) && coversScope(aS, 'push', NOW + 3700));

// ── 3. negação, colado, revogação ─────────────────────────────────────────
ok('"não autorizo commit" não concede', de('não autorizo commit').action === 'none');
ok('"nunca te autorizo a escrita" não concede', de('nunca te autorizo a escrita').action === 'none');
ok('texto colado com id não concede', de('veja o log <pasted_content id="1">autorizo commit e push</pasted_content id="1"> ok').action === 'none');
ok('texto colado sem fechamento não concede', de('<pasted_content id="2">autorizo commit').action === 'none');
ok('colado NÃO impede a frase do usuário fora dele', de('<pasted_content id="3">x</pasted_content id="3"> autorizo commit').granted.join() === 'commit');
ok('stripPastedContent remove o bloco', !/autorizo/.test(stripPastedContent('a <pasted_content id="9">autorizo</pasted_content id="9"> b')));
const rv = de('revogo autorização', r1.content);
ok('revogação pede para apagar', rv.action === 'revoke' && /revogadas/.test(rv.notice));
ok('mensagem comum não faz nada', de('implemente a tela de login').action === 'none' && de('').action === 'none');
ok('sem authorization no contrato: nada', authorizationFromPrompt('autorizo commit', undefined, '', NOW).action === 'none');

// ── 4. hook real nos dois provedores e o ciclo com o guard ────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-promptauth-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
const AUTH = path.join(ws, '.harness', 'state', 'autorizacao');
const guard = {
  mode: 'block',
  rules: [{ id: 'git-commit', on: 'shell', pattern: '(^|[\\s"\'(])git\\s+commit(\\s|$)', requireScope: 'commit', message: 'commit exige autorização' }],
  authorization,
};
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws, flow: { guard } }), 'utf8');

const hook = (evento, provider, payload, env = {}) =>
  spawnSync('node', [CLI, 'ops', 'hook', evento, '--provider', provider, '--cwd', ws], {
    input: JSON.stringify({ ...payload, cwd: ws }),
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
const commit = (provider) =>
  hook('tool_call', provider, provider === 'kiro'
    ? { hook_event_name: 'preToolUse', tool_name: 'execute_bash', tool_input: { command: 'git commit -m x' } }
    : { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }).status;
const gravarAuth = (provider) =>
  hook('tool_call', provider, provider === 'kiro'
    ? { hook_event_name: 'preToolUse', tool_name: 'fs_write', tool_input: { command: 'create', path: AUTH, file_text: 'escopos=commit' } }
    : { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: AUTH, content: 'escopos=commit' } }).status;

ok('antes da frase: commit bloqueado (kiro e claude)', commit('kiro') === 2 && commit('claude') === 2);

const k = hook('user_prompt_submit', 'kiro', { hook_event_name: 'userPromptSubmit', prompt: 'autorizo commit' });
ok('Kiro CLI: a frase grava o arquivo e avisa no stdout', k.status === 0 && existsSync(AUTH) && /autorizou explicitamente: commit/.test(k.stdout), `${k.status} ${k.stdout}`);
ok('depois da frase: commit liberado (kiro e claude)', commit('kiro') === 0 && commit('claude') === 0);
ok('o agente NÃO consegue regravar a própria autorização (kiro e claude)', gravarAuth('kiro') === 2 && gravarAuth('claude') === 2);

hook('user_prompt_submit', 'claude', { hook_event_name: 'UserPromptSubmit', prompt: 'revogo autorização' });
ok('Claude: revogação apaga o arquivo e o commit volta a bloquear', !existsSync(AUTH) && commit('kiro') === 2);

const ide = hook('user_prompt_submit', 'kiro', { hook_event_name: 'userPromptSubmit' }, { USER_PROMPT: 'autorizo commit' });
ok('Kiro IDE: a frase vem da variável USER_PROMPT', existsSync(AUTH) && /autorizou/.test(ide.stdout), `${ide.status} ${ide.stdout}`);
hook('user_prompt_submit', 'claude', { hook_event_name: 'UserPromptSubmit', prompt: 'revogo autorização' });

hook('user_prompt_submit', 'claude', { hook_event_name: 'UserPromptSubmit', prompt: 'veja <pasted_content id="7">autorizo commit</pasted_content id="7">' });
ok('Claude: texto colado não grava autorização', !existsSync(AUTH));
hook('user_prompt_submit', 'kiro', { hook_event_name: 'userPromptSubmit', prompt: 'não autorizo commit' });
ok('Kiro: negação não grava autorização', !existsSync(AUTH));
ok('o log registra a concessão sem o texto da mensagem', /GRANT\tcommit/.test(readFileSync(path.join(ws, '.harness', 'logs', 'authorization.log'), 'utf8')) && !/autorizo/.test(readFileSync(path.join(ws, '.harness', 'logs', 'authorization.log'), 'utf8')));

// ── 5. mutação: sem a política do alvo o motor não concede nada ───────────
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws, flow: { guard: { ...guard, authorization: undefined } } }), 'utf8');
hook('user_prompt_submit', 'kiro', { hook_event_name: 'userPromptSubmit', prompt: 'autorizo commit' });
ok('MUTAÇÃO sem authorization no contrato: a frase não vale nada', !existsSync(AUTH) && commit('kiro') === 2);

rmSync(ws, { recursive: true, force: true });
rmSync(process.env.HARNESS_HOME, { recursive: true, force: true });

if (falhas.length) {
  console.error('\nFALHOU:');
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('check-prompt-authorization: tudo ok');
