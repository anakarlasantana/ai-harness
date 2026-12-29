#!/usr/bin/env node
/**
 * check-guard.mjs — o guard de comandos recusa antes da ação, igual em Kiro e Claude.
 *
 * Prova, com mutação negativa:
 *  1. a MESMA política bloqueia/libera os mesmos casos com payload do Kiro e do Claude
 *     (shell, escrita de arquivo, MCP nos três formatos de nome);
 *  2. autorização do usuário libera só o escopo certo e só no prazo (prazo por escopo);
 *  3. o agente não altera o arquivo de autorização nem os caminhos protegidos (arquivo e shell),
 *     mas lê e executa;
 *  4. `unless`, `whenInput` e `requireInput` funcionam;
 *  5. integração: `ai ops hook tool_call` sai com exit 2 em `block`, exit 0 em `warn`/`off`,
 *     e avisa (não silencia) quando o `flow.guard` não pode ser avaliado;
 *  6. mutação: sem a regra, sem o modo ou sem o arquivo de autorização, o resultado MUDA.
 *
 * O motor não tem regra embutida: todas as regras abaixo são do "alvo" fictício deste teste.
 * 0 crédito; HARNESS_HOME temporário.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-guard-'));
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';
delete process.env.HARNESS_EVENT_SOURCE;

const { evaluateGuard, normalizeGuardCall, GuardConfigSchema } = await import(path.join(RAIZ, 'dist', 'hooks', 'CommandGuard.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-guard-'));
mkdirSync(path.join(ws, '.harness', 'state'), { recursive: true });
const AUTH = path.join(ws, '.harness', 'state', 'autorizacao');

const politica = (extra = {}) =>
  GuardConfigSchema.parse({
    mode: 'block',
    protectedPaths: ['\\.harness/hooks/', '(^|[\\s/])AGENTS\\.md'],
    rules: [
      { id: 'git-commit', on: 'shell', pattern: '(^|[\\s"\'(])git(\\s+-[cC]\\s+\\S+)*\\s+commit(\\s|$)', requireScope: 'commit', message: 'commit exige autorização', fix: 'peça a frase ao usuário' },
      { id: 'git-push', on: 'shell', pattern: '(^|[\\s"\'(])git(\\s+-[cC]\\s+\\S+)*\\s+push(\\s|$)', requireScope: 'push', message: 'push exige autorização' },
      { id: 'force-push', on: 'shell', pattern: 'git\\s+push\\b.*(\\s-f(\\s|$)|--force(\\s|$))', message: 'push forçado nunca' },
      { id: 'long-output', on: 'shell', pattern: '(^|\\s)(vitest|tsc)\\s', unless: '\\|\\s*\\S*summarize', message: 'saída longa sem resumir' },
      { id: 'remote-write', on: 'tool', server: 'azure', action: '(^|_)(update|create|add)_', requireScope: 'remote', message: 'escrita remota exige autorização' },
      { id: 'pr-source', on: 'tool', server: 'azure', action: '(^|_)create_pull_request$', requireInput: { sourceRefName: '^refs/heads/feature/\\d+$' }, message: 'PR só de feature/<id>' },
      { id: 'pr-autocomplete', on: 'tool', server: 'azure', action: '(^|_)create_pull_request$', whenInput: { additionalProperties: 'autoComplete' }, message: 'PR sem autocomplete' },
    ],
    ...extra,
  });

const agora = Math.floor(Date.now() / 1000);
const autorizar = (linhas) => writeFileSync(AUTH, `${linhas.join('\n')}\n`, 'utf8');
const limpar = () => rmSync(AUTH, { force: true });

// payloads por provedor (mesma intenção, formato do provedor)
const kiro = {
  bash: (command) => ({ hook_event_name: 'preToolUse', tool_name: 'execute_bash', tool_input: { command } }),
  write: (p) => ({ hook_event_name: 'preToolUse', tool_name: 'fs_write', tool_input: { command: 'create', path: p, file_text: 'x' } }),
  mcp: (acao, input = {}) => ({ hook_event_name: 'preToolUse', tool_name: `@azure-devops/${acao}`, tool_input: input }),
  mcpIde: (acao, input = {}) => ({ hook_event_name: 'preToolUse', tool_name: `azure-devops-code___${acao}`, tool_input: input }),
  mcpFlat: (acao, input = {}) => ({ hook_event_name: 'preToolUse', tool_name: `mcp_azure_devops_${acao}`, tool_input: input }),
};
const claude = {
  bash: (command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
  write: (p) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: p, content: 'x' } }),
  mcp: (acao, input = {}) => ({ hook_event_name: 'PreToolUse', tool_name: `mcp__azure-devops__${acao}`, tool_input: input }),
};

const veredito = (cfg, provider, payload) => evaluateGuard(cfg, normalizeGuardCall(payload, provider), { cwd: ws }).action;

// ── 1. mesma política, dois provedores ────────────────────────────────────
limpar();
const P = politica();
const casos = [
  // [descrição, fabrica(provedor), esperado]
  ['git status libera', (f) => f.bash('git status -sb'), 'ok'],
  ['git commit sem autorização bloqueia', (f) => f.bash('git commit -m x'), 'block'],
  ['git -C dir commit bloqueia', (f) => f.bash('git -C repo commit --amend'), 'block'],
  ['commit encadeado bloqueia', (f) => f.bash('git add -A && git commit -m x'), 'block'],
  ['commit dentro de bash -c bloqueia', (f) => f.bash('bash -c "git commit -m x"'), 'block'],
  ['git push bloqueia', (f) => f.bash('git push origin x'), 'block'],
  ['push forçado bloqueia', (f) => f.bash('git push --force'), 'block'],
  ['vitest sem resumir bloqueia', (f) => f.bash('npx vitest run'), 'block'],
  ['vitest com resumir libera', (f) => f.bash('npx vitest run 2>&1 | ./bin/summarize x'), 'ok'],
  ['escrita no arquivo de autorização bloqueia', (f) => f.write(AUTH), 'block'],
  ['escrita em caminho protegido bloqueia', (f) => f.write(path.join(ws, '.harness', 'hooks', 'x.sh')), 'block'],
  ['escrita em AGENTS.md bloqueia', (f) => f.write(path.join(ws, 'AGENTS.md')), 'block'],
  ['escrita em arquivo comum libera', (f) => f.write(path.join(ws, 'src', 'a.ts')), 'ok'],
  ['redirecionar para autorização bloqueia', (f) => f.bash(`echo escopos=commit > ${AUTH}`), 'block'],
  ['tee no hook bloqueia', (f) => f.bash('echo x | tee .harness/hooks/a.sh'), 'block'],
  ['sed -i no AGENTS bloqueia', (f) => f.bash('sed -i s/a/b/ AGENTS.md'), 'block'],
  ['rm no hook bloqueia', (f) => f.bash('rm .harness/hooks/a.sh'), 'block'],
  ['bash -c que grava no hook bloqueia', (f) => f.bash('bash -c "echo x > .harness/hooks/a.sh"'), 'block'],
  ['ler o hook libera', (f) => f.bash('cat .harness/hooks/a.sh'), 'ok'],
  ['executar o hook libera', (f) => f.bash('bash .harness/hooks/a.sh'), 'ok'],
];
for (const [nome, fab, esperado] of casos) {
  ok(`kiro   · ${nome}`, veredito(P, 'kiro', fab(kiro)) === esperado);
  ok(`claude · ${nome}`, veredito(P, 'claude', fab(claude)) === esperado);
}

// MCP: três formatos de nome do Kiro e o do Claude, mesma regra
const mcp = [
  ['leitura libera', 'get_work_item', 'ok'],
  ['escrita bloqueia', 'update_work_item', 'block'],
  ['criação bloqueia', 'create_work_item', 'block'],
];
for (const [nome, acao, esperado] of mcp) {
  ok(`kiro cli  · MCP ${nome}`, veredito(P, 'kiro', kiro.mcp(acao)) === esperado);
  ok(`kiro ide  · MCP ${nome}`, veredito(P, 'kiro', kiro.mcpIde(acao)) === esperado);
  ok(`kiro flat · MCP ${nome}`, veredito(P, 'kiro', kiro.mcpFlat(acao)) === esperado);
  ok(`claude    · MCP ${nome}`, veredito(P, 'claude', claude.mcp(acao)) === esperado);
}
const chamada = normalizeGuardCall(claude.mcp('update_work_item'), 'claude');
ok('normalização: Claude separa servidor e ação', chamada.kind === 'mcp' && chamada.server === 'azure-devops' && chamada.action === 'update_work_item', JSON.stringify(chamada));
const chamadaKiro = normalizeGuardCall(kiro.mcp('update_work_item'), 'kiro');
ok('normalização: Kiro CLI separa servidor e ação', chamadaKiro.server === 'azure-devops' && chamadaKiro.action === 'update_work_item', JSON.stringify(chamadaKiro));
ok('normalização: nome de outro servidor não casa a regra', veredito(P, 'claude', { tool_name: 'mcp__outro__update_work_item', tool_input: {} }) === 'ok');

// ── 2. autorização do usuário: escopo e prazo (por escopo) ────────────────
autorizar([`ate=${agora + 3600}`, 'escopos=commit', `ate_commit=${agora + 3600}`]);
for (const [prov, f] of [['kiro', kiro], ['claude', claude]]) {
  ok(`${prov} · autorizo commit libera commit`, veredito(P, prov, f.bash('git commit -m x')) === 'ok');
  ok(`${prov} · autorizo commit NÃO libera push`, veredito(P, prov, f.bash('git push origin x')) === 'block');
  ok(`${prov} · autorização NÃO libera push forçado (regra sem escopo)`, veredito(P, prov, f.bash('git push --force')) === 'block');
  ok(`${prov} · autorização NÃO libera escrita no arquivo dela`, veredito(P, prov, f.write(AUTH)) === 'block');
}
autorizar([`ate=${agora + 3600}`, 'escopos=commit push', `ate_commit=${agora + 3600}`, `ate_push=${agora - 5}`]);
ok('prazo por escopo: commit vale, push expirado bloqueia (kiro)', veredito(P, 'kiro', kiro.bash('git commit -m x')) === 'ok' && veredito(P, 'kiro', kiro.bash('git push origin x')) === 'block');
ok('prazo por escopo: o mesmo no Claude', veredito(P, 'claude', claude.bash('git commit -m x')) === 'ok' && veredito(P, 'claude', claude.bash('git push origin x')) === 'block');
autorizar([`ate=${agora - 5}`, 'escopos=commit']);
ok('autorização expirada bloqueia', veredito(P, 'kiro', kiro.bash('git commit -m x')) === 'block');
autorizar([`ate=${agora + 3600}`, 'escopos=remote', `ate_remote=${agora + 3600}`]);
ok('escopo remoto libera escrita MCP (kiro e claude)', veredito(P, 'kiro', kiro.mcp('update_work_item')) === 'ok' && veredito(P, 'claude', claude.mcp('update_work_item')) === 'ok');

// ── 3. whenInput / requireInput (restrição do que o escopo permite) ───────
const pr = (source, extra = {}) => ({ sourceRefName: source, targetRefName: 'refs/heads/feature/fe-1', ...extra });
ok('PR da branch certa passa com autorização', veredito(P, 'claude', claude.mcp('create_pull_request', pr('refs/heads/feature/123'))) === 'ok');
ok('PR de branch fora do fluxo bloqueia mesmo autorizado', veredito(P, 'claude', claude.mcp('create_pull_request', pr('refs/heads/develop'))) === 'block');
ok('PR com autocomplete bloqueia mesmo autorizado', veredito(P, 'kiro', kiro.mcp('create_pull_request', pr('refs/heads/feature/123', { additionalProperties: { autoComplete: true } }))) === 'block');
limpar();

// ── 4. modos ──────────────────────────────────────────────────────────────
const W = politica({ mode: 'warn' });
ok('warn: avisa mas não bloqueia', veredito(W, 'kiro', kiro.bash('git commit -m x')) === 'warn');
const comModoDaRegra = GuardConfigSchema.parse({ mode: 'warn', rules: [{ id: 'r', on: 'shell', pattern: 'rm -rf', mode: 'block', message: 'm' }] });
ok('modo da regra vence o do guard', veredito(comModoDaRegra, 'claude', claude.bash('rm -rf x')) === 'block');
ok('off: nada é avaliado', veredito(politica({ mode: 'off' }), 'kiro', kiro.bash('git commit -m x')) === 'ok');
ok('sem política: nada é avaliado', veredito(undefined, 'kiro', kiro.bash('git commit -m x')) === 'ok');

// ── 5. contrato: regex inválida reprova na leitura ────────────────────────
let invalido = false;
try {
  GuardConfigSchema.parse({ mode: 'block', rules: [{ id: 'x', on: 'shell', pattern: '(', message: 'm' }] });
} catch {
  invalido = true;
}
ok('regex inválida reprova no contrato', invalido);
let semPadrao = false;
try {
  GuardConfigSchema.parse({ mode: 'block', rules: [{ id: 'x', on: 'shell', message: 'm' }] });
} catch {
  semPadrao = true;
}
ok('regra shell sem pattern reprova no contrato', semPadrao);

// ── 6. integração: o hook de verdade (exit 2 = o runtime do chat recusa) ──
const gravarContexto = (flow) =>
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws, ...(flow ? { flow } : {}) }), 'utf8');
const hook = (provider, payload) =>
  spawnSync('node', [CLI, 'ops', 'hook', 'tool_call', '--provider', provider, '--cwd', ws], {
    input: JSON.stringify({ ...payload, cwd: ws }),
    encoding: 'utf8',
    env: process.env,
  });

gravarContexto({ mode: 'off', guard: P });
for (const [prov, f] of [['kiro', kiro], ['claude', claude]]) {
  const r = hook(prov, f.bash('git commit -m x'));
  ok(`${prov} · hook: block => exit 2 com motivo e correção`, r.status === 2 && /BLOQUEADO/.test(r.stderr) && /git-commit/.test(r.stderr) && /peça a frase/.test(r.stderr), `status=${r.status} ${r.stderr}`);
  ok(`${prov} · hook: comando liberado => exit 0`, hook(prov, f.bash('git status')).status === 0);
}
ok('hook: independe de flow.mode (off) e de sessão', hook('kiro', kiro.bash('git push')).status === 2);

gravarContexto({ guard: W });
const rw = hook('claude', claude.bash('git commit -m x'));
ok('hook: warn => exit 0 e avisa no stderr', rw.status === 0 && /AVISO do guard/.test(rw.stderr), `status=${rw.status} ${rw.stderr}`);

// registro para medir falso positivo: regra e provedor, nunca o texto do comando
{
  const LOG = path.join(ws, '.harness', 'logs', 'command-guard.log');
  const lerLog = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '');
  rmSync(LOG, { force: true });
  hook('claude', claude.bash('git commit -m "segredo-no-texto"'));
  hook('kiro', kiro.bash('git status'));
  const linhas = existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n') : [];
  ok('log: o disparo em warn é registrado (regra, ação, provedor, tipo)', linhas.length === 1 && /\twarn\tclaude\tshell\tgit-commit$/.test(linhas[0] ?? ''), linhas.join(' | '));
  ok('log: não grava o texto do comando', !lerLog().includes('segredo-no-texto'));
  ok('log: comando liberado não gera linha', linhas.length === 1);
  gravarContexto({ guard: P });
  hook('kiro', kiro.bash('git push origin x'));
  ok('log: o bloqueio também é registrado', /\tblock\tkiro\tshell\tgit-push$/m.test(lerLog()));
}

gravarContexto({ guard: { ...P, mode: 'off' } });
ok('hook: guard em off => exit 0', hook('kiro', kiro.bash('git commit -m x')).status === 0);

gravarContexto({ guard: { mode: 'block', rules: [{ id: 'x', on: 'shell', pattern: '(', message: 'm' }] } });
const rinv = hook('kiro', kiro.bash('git status'));
ok('hook: contrato inválido AVISA (não silencia nem derruba)', rinv.status === 0 && /não foi possível avaliar/.test(rinv.stderr), `status=${rinv.status} ${rinv.stderr}`);

gravarContexto(null);
ok('hook: alvo sem flow.guard => exit 0 e silêncio', hook('claude', claude.bash('git push')).status === 0);

// autorização gravada pelo "hook do usuário" libera no hook de verdade
gravarContexto({ guard: P });
autorizar([`ate=${agora + 3600}`, 'escopos=commit', `ate_commit=${agora + 3600}`]);
ok('hook: autorização do usuário libera o escopo (kiro e claude)', hook('kiro', kiro.bash('git commit -m x')).status === 0 && hook('claude', claude.bash('git commit -m x')).status === 0);
ok('hook: mas não o escopo vizinho', hook('claude', claude.bash('git push origin x')).status === 2);

// ── 7. mutação negativa ───────────────────────────────────────────────────
limpar();
const semRegra = politica({ rules: [] });
ok('MUTAÇÃO sem a regra de commit: o commit passa (a política é quem decide)', veredito(semRegra, 'kiro', kiro.bash('git commit -m x')) === 'ok');
const semProtecao = GuardConfigSchema.parse({ mode: 'block', rules: [] });
ok('MUTAÇÃO sem protectedPaths: o hook do alvo continua livre, mas a autorização continua protegida', veredito(semProtecao, 'claude', claude.write(path.join(ws, '.harness', 'hooks', 'x.sh'))) === 'ok' && veredito(semProtecao, 'claude', claude.write(AUTH)) === 'block');
const outroArquivo = politica({ authorizationFile: '.harness/state/outro' });
autorizar([`ate=${agora + 3600}`, 'escopos=commit', `ate_commit=${agora + 3600}`]);
ok('MUTAÇÃO apontando outro arquivo de autorização: a autorização deixa de valer', veredito(outroArquivo, 'kiro', kiro.bash('git commit -m x')) === 'block');
limpar();

rmSync(ws, { recursive: true, force: true });
rmSync(process.env.HARNESS_HOME, { recursive: true, force: true });

if (falhas.length) {
  console.error('\nFALHOU:');
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('check-guard: tudo ok');
