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
// MON-006: o hook grava no monitor CENTRAL — no teste redireciona para um tmp
// (não sujar `~/.harness` do usuário).
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-'));
// OFF-001: e não pode criar agentes no agent-office-3d real (caminho de config
// inexistente → a ponte sai em silêncio; cobre o check rodado sozinho).
process.env.AGENT_OFFICE_HOME = path.join(process.env.HARNESS_HOME, 'office-inexistente');
process.env.HARNESS_OFFICE_DISABLED = '1';
// O caso CA-1 (source=real) testa a CLASSIFICAÇÃO, não o rótulo forçado pelo
// runner do check (`HARNESS_EVENT_SOURCE=test`). Mesma prática do
// check-monitor-fidelity: solta a variável antes dos casos "real".
delete process.env.HARNESS_EVENT_SOURCE;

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

// workspace com .harness/ e os 4 provedores (1 deles sem hook: cursor).
// Nome neutro: o harness não conhece repositório (MON-007 RN-9).
const ws = mkdtempSync(path.join(tmpdir(), 'harness-hooks-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
const contexto = (umbrella) =>
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws, umbrella }), 'utf8');
const UMBRELLA = {
  enabled: true,
  providers: ['cline', 'kiro', 'claude', 'cursor'],
  defaultAgent: 'harness-orchestrator',
  importHooks: ['.kiro/hooks/guarda.json'],
};
contexto(UMBRELLA);
// Agentes do Kiro (o que `ai ops kiro sync-agents` gera) + um hook próprio do alvo
// no formato v1 + o arquivo legado que versões antigas geravam (destino não lido).
mkdirSync(path.join(ws, '.kiro', 'agents'), { recursive: true });
mkdirSync(path.join(ws, '.kiro', 'hooks'), { recursive: true });
const agente = (nome, model) =>
  writeFileSync(
    path.join(ws, '.kiro', 'agents', `${nome}.json`),
    JSON.stringify({ name: nome, description: nome, model, tools: ['read'] }, null, 2),
    'utf8',
  );
agente('harness-orchestrator', 'auto');
agente('harness-code', 'modelo-barato');
agente('outro-agente', 'qualquer');
writeFileSync(
  path.join(ws, '.kiro', 'hooks', 'guarda.json'),
  JSON.stringify({ version: 'v1', hooks: [
    { name: 'guarda', trigger: 'PreToolUse', matcher: '*', action: { type: 'command', command: 'bash guarda.sh', timeout: 20 } },
    { name: 'frase', trigger: 'UserPromptSubmit', action: { type: 'command', command: 'bash frase.sh', timeout: 10 } },
    { name: 'fecha', trigger: 'Stop', action: { type: 'command', command: 'bash fecha.sh', timeout: 20 } },
    { name: 'inicio', trigger: 'SessionStart', action: { type: 'command', command: 'bash inicio.sh' } },
    { name: 'so-ide', trigger: 'PostFileCreate', action: { type: 'command', command: 'bash so-ide.sh' } },
    { name: 'prompt', trigger: 'UserPromptSubmit', action: { type: 'agent', prompt: 'x' } },
  ] }),
  'utf8',
);
writeFileSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.json'), '{"version":"v1","hooks":[]}', 'utf8');
writeFileSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.sh'), '#!/bin/sh\n', 'utf8');

// 1. sync --emit gera regra + adaptadores de hook ONDE cada provedor lê
ok('sync --emit roda', runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws }).status === 0);
ok('gerou o adaptador canônico .harness/hook.mjs', existsSync(path.join(ws, '.harness', 'hook.mjs')));
for (const nome of [
  'TaskStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'TaskComplete',
  'TaskError',
  'TaskCancel',
  'TaskResume',
]) {
  ok(`gerou .clinerules/hooks/${nome}`, existsSync(path.join(ws, '.clinerules', 'hooks', nome)));
}
const lerAgente = (nome) => JSON.parse(readFileSync(path.join(ws, '.kiro', 'agents', `${nome}.json`), 'utf8'));
const KIRO_TRIGGERS = ['agentSpawn', 'userPromptSubmit', 'preToolUse', 'postToolUse', 'stop'];
for (const nome of ['harness-orchestrator', 'harness-code']) {
  const hooks = lerAgente(nome).hooks ?? {};
  ok(`kiro: ${nome} tem hook do harness nos 5 triggers do agente`, KIRO_TRIGGERS.every((t) => JSON.stringify(hooks[t] ?? []).includes('.harness/hook.mjs')));
  ok(`kiro: ${nome} passa o próprio nome ao hook`, JSON.stringify(hooks.agentSpawn ?? []).includes(` kiro ${nome}`));
  ok(`kiro: ${nome} recebe o hook importado do alvo (preToolUse)`, JSON.stringify(hooks.preToolUse ?? []).includes('bash guarda.sh'));
}
ok('kiro: comando usa caminho absoluto da raiz (sessão aberta em subdiretório)', JSON.stringify(lerAgente('harness-code').hooks.stop).includes(path.join(ws, '.harness', 'hook.mjs')));
ok('kiro: agente fora do prefixo não é tocado', lerAgente('outro-agente').hooks === undefined);
ok('kiro: preserva os campos do agente', lerAgente('harness-code').model === 'modelo-barato');
const settingsKiro = JSON.parse(readFileSync(path.join(ws, '.kiro', 'settings', 'cli.json'), 'utf8'));
ok('kiro: .kiro/settings/cli.json define chat.defaultAgent do contrato', settingsKiro['chat.defaultAgent'] === 'harness-orchestrator');
ok('kiro: removeu .kiro/hooks/harness-sessao.* (destino que o Kiro CLI não lê)', !existsSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.json')) && !existsSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.sh')));
ok('kiro: hook próprio do alvo continua no lugar', existsSync(path.join(ws, '.kiro', 'hooks', 'guarda.json')));
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('kiro: 2º sync não duplica hooks', (lerAgente('harness-code').hooks.preToolUse ?? []).length === 2);
ok('kiro: recebe os mesmos hooks do alvo que o Claude (frase, início, fecha)', JSON.stringify(lerAgente('harness-code').hooks.userPromptSubmit).includes('frase.sh') && JSON.stringify(lerAgente('harness-code').hooks.agentSpawn).includes('inicio.sh') && JSON.stringify(lerAgente('harness-code').hooks.stop).includes('bash fecha.sh'));
// Tirar um arquivo de importHooks remove o comando dos agentes (não vira "hook de outro dono").
contexto({ ...UMBRELLA, importHooks: [] });
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('kiro: hook retirado de importHooks sai dos agentes', !JSON.stringify(lerAgente('harness-code').hooks).includes('bash guarda.sh'));
contexto(UMBRELLA);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('kiro: hook reimportado volta', JSON.stringify(lerAgente('harness-code').hooks.preToolUse ?? []).includes('bash guarda.sh'));
// Paridade: o Claude recebe os MESMOS hooks do alvo que o Kiro (umbrella.importHooks).
const lerClaude = () => JSON.parse(readFileSync(path.join(ws, '.claude', 'settings.json'), 'utf8')).hooks ?? {};
const comandosClaude = (ev) => (lerClaude()[ev] ?? []).flatMap((g) => (g.hooks ?? []).map((h) => h.command));
ok('claude: recebe o guard importado no PreToolUse (matcher *)', comandosClaude('PreToolUse').includes('bash guarda.sh') && (lerClaude().PreToolUse ?? []).some((g) => g.matcher === '*' && JSON.stringify(g).includes('guarda.sh')));
ok('claude: recebe o hook da frase no UserPromptSubmit', comandosClaude('UserPromptSubmit').includes('bash frase.sh'));
ok('claude: recebe o hook de início no SessionStart', comandosClaude('SessionStart').includes('bash inicio.sh'));
ok('claude: Stop traduz "exit 1 = continue" do Kiro para exit 2 do Claude', comandosClaude('Stop').some((c) => c.startsWith('bash fecha.sh;') && /exit 2/.test(c)));
const traduzido = comandosClaude('Stop').find((c) => c.startsWith('bash fecha.sh;')) ?? '';
const rodar = (codigo) => spawnSync('bash', ['-c', traduzido.replace('bash fecha.sh', `(exit ${codigo})`)]).status;
ok('claude: tradução do Stop — 1 vira 2, 0 fica 0, 2 fica 2', rodar(1) === 2 && rodar(0) === 0 && rodar(2) === 2);
ok('claude: o hook do harness continua em cada evento', ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'].every((e) => comandosClaude(e).some((c) => c.includes('.harness/hook.mjs'))));
ok('claude: hook de evento que o Claude não tem fica fora (PostFileCreate)', !JSON.stringify(lerClaude()).includes('so-ide.sh'));
ok('claude: hook do tipo agent fica fora (igual ao Kiro)', !Object.keys(lerClaude()).some((e) => JSON.stringify(lerClaude()[e]).includes('"prompt"')));
ok('claude: 2º sync não duplica', comandosClaude('PreToolUse').filter((c) => c === 'bash guarda.sh').length === 1 && comandosClaude('Stop').filter((c) => c.startsWith('bash fecha.sh')).length === 1);
// hook de outro dono no settings do Claude sobrevive ao sync
{
  const abs = path.join(ws, '.claude', 'settings.json');
  const atual = JSON.parse(readFileSync(abs, 'utf8'));
  atual.hooks.PreToolUse.unshift({ matcher: 'Bash', hooks: [{ type: 'command', command: 'bash dono.sh' }] });
  writeFileSync(abs, JSON.stringify(atual), 'utf8');
}
contexto({ ...UMBRELLA, importHooks: [] });
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('claude: hook retirado de importHooks sai do settings (inclusive o Stop traduzido)', !JSON.stringify(lerClaude()).includes('guarda.sh') && !JSON.stringify(lerClaude()).includes('fecha.sh'));
ok('claude: hook de outro dono sobrevive', comandosClaude('PreToolUse').includes('bash dono.sh'));
contexto(UMBRELLA);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('claude: hook reimportado volta', comandosClaude('PreToolUse').includes('bash guarda.sh'));
// O adaptador repassa o exit 2 (recusa) e o motivo; qualquer outro código vira 0.
{
  const fake = path.join(ws, 'ai-falso.sh');
  writeFileSync(fake, '#!/bin/sh\ncat >/dev/null\necho "motivo do bloqueio" >&2\nexit "${CODIGO:-0}"\n', 'utf8');
  spawnSync('chmod', ['+x', fake]);
  const adaptador = (codigo) =>
    spawnSync('node', [path.join(ws, '.harness', 'hook.mjs'), 'tool_call', 'claude'], { input: '{}', encoding: 'utf8', env: { ...process.env, AI_BIN: fake, CODIGO: String(codigo) } });
  const b = adaptador(2);
  ok('adaptador: exit 2 do harness chega ao provedor com o motivo', b.status === 2 && /motivo do bloqueio/.test(b.stderr), `status=${b.status}`);
  ok('adaptador: erro comum (1) não derruba a sessão', adaptador(1).status === 0);
  ok('adaptador: sucesso continua 0', adaptador(0).status === 0);
}
// Validação pelo próprio provedor, quando o binário existe na máquina.
const kiroBin = spawnSync('sh', ['-c', 'command -v kiro-cli'], { encoding: 'utf8' }).stdout.trim();
if (kiroBin) {
  // O validate sai 0 mesmo quando reprova: o veredito está na mensagem.
  const valida = (arquivo) => {
    const r = spawnSync(kiroBin, ['agent', 'validate', '--path', arquivo], { encoding: 'utf8' });
    return { ok: r.status === 0 && !/invalid|error/i.test(`${r.stderr}${r.stdout}`), msg: `${r.stderr}${r.stdout}`.slice(0, 200) };
  };
  const vCode = valida(path.join(ws, '.kiro', 'agents', 'harness-code.json'));
  ok('kiro: `kiro-cli agent validate` aceita o agente com hooks', vCode.ok, vCode.msg);
  const ruim = path.join(ws, 'agente-ruim.json');
  writeFileSync(ruim, JSON.stringify({ name: 'x', hooks: { agentSpawn: [{ cmd: 1 }] } }), 'utf8');
  ok('kiro: mutação negativa — validate reprova hook malformado', !valida(ruim).ok);
} else {
  console.log('  skip kiro-cli ausente: validação pelo provedor não rodou');
}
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

// 3b. MON-007 CA-3: hook fora do destino lido, agente padrão sem hook, padrão não declarado
const checkSaida = () => {
  const r = runCli(['ops', 'umbrella', 'check', '--json'], { cwd: ws });
  return { status: r.status, problemas: (JSON.parse(r.stdout || '{}').problems ?? []).join(' | ') };
};
writeFileSync(path.join(ws, '.kiro', 'hooks', 'harness-sessao.json'), '{}', 'utf8');
let c = checkSaida();
ok('kiro: hook em .kiro/hooks/ (destino não lido) reprova', c.status === 1 && c.problemas.includes('não lê'), c.problemas);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
const semHooks = lerAgente('harness-orchestrator');
delete semHooks.hooks;
writeFileSync(path.join(ws, '.kiro', 'agents', 'harness-orchestrator.json'), JSON.stringify(semHooks), 'utf8');
c = checkSaida();
ok('kiro: agente padrão sem os hooks reprova', c.status === 1 && c.problemas.includes('harness-orchestrator'), c.problemas);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
writeFileSync(path.join(ws, '.kiro', 'settings', 'cli.json'), '{"chat.defaultAgent":"kiro_default"}', 'utf8');
c = checkSaida();
ok('kiro: chat.defaultAgent diferente do contrato reprova', c.status === 1 && c.problemas.includes('chat.defaultAgent'), c.problemas);
contexto({ ...UMBRELLA, defaultAgent: undefined });
c = checkSaida();
ok('kiro: sem umbrella.defaultAgent reprova com a correção', c.status === 1 && c.problemas.includes('umbrella.defaultAgent'), c.problemas);
contexto(UMBRELLA);
runCli(['ops', 'umbrella', 'sync', '--emit'], { cwd: ws });
ok('kiro: re-sync deixa o check verde', runCli(['ops', 'umbrella', 'check'], { cwd: ws }).status === 0);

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
ok('merge não duplica SessionStart em 2 syncs', (depois.hooks.SessionStart ?? []).filter((g) => JSON.stringify(g).includes('.harness/hook.mjs')).length === 1 && (depois.hooks.SessionStart ?? []).filter((g) => JSON.stringify(g).includes('inicio.sh')).length === 1);
ok('Claude usa o adaptador canônico no comando', JSON.stringify(depois.hooks.SessionStart ?? []).includes('.harness/hook.mjs'));
ok('Claude recebe PreToolUse/PostToolUse do harness (delegação visível)', ['PreToolUse', 'PostToolUse'].every((n) => JSON.stringify(depois.hooks[n] ?? []).includes('.harness/hook.mjs')));
ok('Claude: merge não duplica o PreToolUse do harness', (depois.hooks.PreToolUse ?? []).filter((e) => JSON.stringify(e).includes('.harness/hook.mjs')).length === 1);

// 5. normalizarEvento: payloads dos 3 formatos (via `--json`)
const eventsPath = path.join(ws, '.harness', 'logs', 'events.jsonl');
const caso = (evento, payload) => {
  const r = runCli(['ops', 'hook', evento, '--cwd', ws, '--json'], { cwd: ws, input: payload ? JSON.stringify(payload) : '' });
  return r.status === 0 ? JSON.parse(r.stdout || '{}') : { erro: r.status };
};
ok('Cline prompt_submit → user_prompt_submit', caso('', { hookName: 'prompt_submit' }).evento === 'user_prompt_submit');
ok('Claude UserPromptSubmit → user_prompt_submit', caso('', { hook_event_name: 'UserPromptSubmit' }).evento === 'user_prompt_submit');
ok('Kiro SessionStart → session_start', caso('', { trigger: 'SessionStart' }).evento === 'session_start');
ok('Kiro agentSpawn (agente) → session_start', caso('', { hook_event_name: 'agentSpawn' }).evento === 'session_start');
ok('Cline TaskStart → session_start', caso('TaskStart').evento === 'session_start');
ok('Cline PreToolUse → tool_call', caso('PreToolUse').evento === 'tool_call');
ok('Cline PostToolUse → tool_result', caso('PostToolUse').evento === 'tool_result');
ok('Cline TaskError → agent_error', caso('TaskError').evento === 'agent_error');
ok('Cline TaskCancel → agent_abort', caso('TaskCancel').evento === 'agent_abort');
ok('Cline TaskComplete → agent_end', caso('TaskComplete').evento === 'agent_end');
// Fases: o chat deixa de ser só waiting/thinking (antes: agent_end→waiting).
// Lê o último evento gravado no events.jsonl (o artefato, não o resumo do CLI).
const eventoGravado = (evt, payload) => {
  const r = runCli(['ops', 'hook', evt, '--cwd', ws], { cwd: ws, input: payload ? JSON.stringify(payload) : '' });
  if (r.status !== 0) return {};
  const ls = readFileSync(eventsPath, 'utf8').trim().split('\n').filter(Boolean);
  return ls.length ? JSON.parse(ls[ls.length - 1]) : {};
};
ok('agent_end → fase done', eventoGravado('agent_end').phase === 'done');
ok('PreToolUse readFile → fase reading', eventoGravado('PreToolUse', { preToolUse: { toolName: 'readFile' } }).phase === 'reading');
ok('PreToolUse write → fase writing', eventoGravado('PreToolUse', { preToolUse: { toolName: 'write_to_file' } }).phase === 'writing');
ok('PreToolUse bash → fase testing', eventoGravado('PreToolUse', { preToolUse: { toolName: 'bash' } }).phase === 'testing');
ok('agent_error → fase error', eventoGravado('TaskError').phase === 'error');
// Identidade: uma persona de chat POR PROVEDOR (não uma por conversa); a conversa
// vai em sessionId (session) e o turno em runId (MON-005).
const evSessao = eventoGravado('', { hookName: 'prompt_submit', taskId: 'abc123' });
ok('taskId do payload vira traceId', evSessao.traceId === 'abc123');
ok('agentId é UM por provedor (chat@cline), não por conversa', evSessao.agentId === 'chat@cline');
ok('sessionId = a conversa (taskId)', evSessao.sessionId === 'abc123');
ok('runId preenchido (turno dentro da sessão)', typeof evSessao.runId === 'string' && evSessao.runId.length > 0);
const evOutra = eventoGravado('', { hookName: 'prompt_submit', taskId: 'outra-conv' });
ok('2 conversas não criam 2 personas (mesmo agentId, sessions diferentes)', evOutra.agentId === evSessao.agentId && evOutra.sessionId !== evSessao.sessionId);
ok('sem payload, provedor default é cline (não "provedor")', caso('TaskStart').provedor === 'cline');

// 6. sem .harness/ → sai 0 e não escreve nada
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-hooks2-'));
const rSem = runCli(['ops', 'hook', 'session_start', '--cwd', ws2], { cwd: ws2 });
ok('sem .harness/: hook sai 0', rSem.status === 0);
ok('sem .harness/: nenhum arquivo criado', !existsSync(path.join(ws2, '.harness')));
rmSync(ws2, { recursive: true, force: true });

// 7. com .harness/ → grava linha nova em events.jsonl com squad=chat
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

// MON-006: o monitor é CENTRAL — o hook grava em `<HARNESS_HOME>/logs/events.jsonl`
// (de qualquer projeto) + espelho no projeto; o evento traz `project`/`cwd`.
const centralPath = path.join(process.env.HARNESS_HOME, 'logs', 'events.jsonl');
ok('MON-006: hook grava no monitor CENTRAL (HARNESS_HOME)', existsSync(centralPath));
const centralLinhas = existsSync(centralPath) ? readFileSync(centralPath, 'utf8').trim().split('\n').filter(Boolean) : [];
const evCentral = centralLinhas.length ? JSON.parse(centralLinhas[centralLinhas.length - 1]) : {};
ok('MON-006: evento no central tem squad=chat', evCentral.squad === 'chat');
ok('MON-006: evento traz project (basename do cwd)', evCentral.project === path.basename(ws), String(evCentral.project));
ok('MON-006: evento traz cwd', typeof evCentral.cwd === 'string' && evCentral.cwd.length > 0);
const evLocal = JSON.parse(readFileSync(eventsPath, 'utf8').trim().split('\n').filter(Boolean).pop() || '{}');
ok('MON-006: espelho no projeto também tem project', evLocal.project === path.basename(ws));

rmSync(ws, { recursive: true, force: true });

// 8. MON-007 CA-1: sessão real do Kiro (agente nomeado) num alvo FORA do tmp
// (onde o evento é trabalho real): início, mensagem e fim com source=real,
// provider e sessionId vindo de KIRO_SESSION_ID.
{
  const wsReal = mkdtempSync(path.join(RAIZ, 'node_modules', '.cache-harness-hooks-'));
  mkdirSync(path.join(wsReal, '.harness'), { recursive: true });
  writeFileSync(path.join(wsReal, '.harness', 'context.json'), '{}', 'utf8');
  const env = { ...process.env, KIRO_SESSION_ID: 'sessao-real-1' };
  delete env.HARNESS_EVENT_SOURCE;
  const evs = [];
  for (const [evento, payload] of [
    ['session_start', { hook_event_name: 'agentSpawn' }],
    ['user_prompt_submit', { hook_event_name: 'userPromptSubmit', prompt: 'oi' }],
    ['agent_end', { hook_event_name: 'stop' }],
  ]) {
    spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', wsReal, '--provider', 'kiro', '--agent', 'harness-orchestrator'], {
      cwd: wsReal,
      env,
      input: JSON.stringify(payload),
    });
    const ls = readFileSync(centralPath, 'utf8').trim().split('\n').filter(Boolean);
    evs.push(JSON.parse(ls[ls.length - 1]));
  }
  ok('CA-1: início/mensagem/fim viram waiting/thinking/done', evs.map((e) => e.phase).join(',') === 'waiting,thinking,done', evs.map((e) => e.phase).join(','));
  ok('CA-1: source=real fora do diretório temporário', evs.every((e) => e.source === 'real'), evs.map((e) => e.source).join(','));
  ok('CA-1: provider=kiro', evs.every((e) => e.provider === 'kiro'));
  ok('CA-1: sessionId = KIRO_SESSION_ID', evs.every((e) => e.sessionId === 'sessao-real-1'));
  ok('CA-1: agentId = agente nomeado @ provedor', evs.every((e) => e.agentId === 'harness-orchestrator@kiro'));
  rmSync(wsReal, { recursive: true, force: true });
}

// OFF-001 CA-6: o runner do `npm run check` desliga a ponte do office (os checks
// não podem criar agentes no agent-office-3d real).
{
  const runner = readFileSync(path.join(RAIZ, 'scripts', 'run-check-isolated.mjs'), 'utf8');
  ok('OFF-001 CA-6: run-check-isolated desliga o office (HARNESS_OFFICE_DISABLED)', /HARNESS_OFFICE_DISABLED:\s*'1'/.test(runner));
  ok('OFF-001 CA-6: check-hooks isola o office no próprio processo', process.env.HARNESS_OFFICE_DISABLED === '1' || /HARNESS_OFFICE_DISABLED|AGENT_OFFICE_HOME/.test(readFileSync(fileURLToPath(import.meta.url), 'utf8')));
}

if (falhas.length === 0) {
  console.log('\ncheck-hooks: tudo ok');
  process.exit(0);
}
console.error('  FAIL hooks:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
