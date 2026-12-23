#!/usr/bin/env node
/**
 * check-flow-policy.mjs — a política de fluxo do chat (MON-009 CA-5/CA-6/CA-7).
 *
 * Prova, com mutação negativa:
 *   CA-5  em `warn`: edição de produto sem spec aprovada, `code` de risco sem
 *         delegação, revisão pelo próprio autor → registra o alerta e PERMITE;
 *   CA-6  em `block`: violação antes da ação → recusa (exit 2) com motivo e
 *         correção; em `off`: nada muda;
 *   CA-7  fim do turno: arquivo de produto alterado por script durante a sessão
 *         é apontado; o que já estava alterado ANTES da sessão é ignorado.
 *
 * Git real em workspace temporário; 0 crédito; HARNESS_HOME temporário.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-flow-policy-'));
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';
delete process.env.HARNESS_EVENT_SOURCE;

const { flowViolations, evaluateFlowPolicy, globRegex, productChanges } = await import(
  path.join(RAIZ, 'dist', 'hooks', 'FlowPolicy.js')
);

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

const base = {
  demand: 'DEM-042',
  specApproved: false,
  planHasRisk: false,
  delegatedStage: false,
  wroteProduct: true,
  ranReview: false,
  unobservedProductChanges: [],
};
const regras = (f) => flowViolations({ ...base, ...f }).map((v) => v.rule);

// ── CA-5: regras, e o avaliador que decide warn/block/off ──────────────────
ok('CA-5: escrita sem spec aprovada → escrita-sem-spec', regras({}).includes('escrita-sem-spec'));
ok('CA-5: com spec aprovada não viola', regras({ specApproved: true }).length === 0);
ok('CA-5: demanda pequena sem spec no alvo (sem demanda) não viola', regras({ demand: null }).length === 0);
ok('CA-5: code de risco sem delegação → code-risco-sem-delegacao', regras({ specApproved: true, planHasRisk: true }).includes('code-risco-sem-delegacao'));
ok('CA-5: com delegação a agente de etapa não viola', regras({ specApproved: true, planHasRisk: true, delegatedStage: true }).length === 0);
ok('CA-5: revisão pelo próprio autor → revisao-propria', regras({ specApproved: true, ranReview: true }).includes('revisao-propria'));
const warn = evaluateFlowPolicy('warn', flowViolations(base));
ok('CA-5: `warn` registra violação e PERMITE (action warn)', warn.action === 'warn' && warn.violations.length > 0 && /AVISO/.test(warn.message), JSON.stringify(warn));
const block = evaluateFlowPolicy('block', flowViolations(base));
ok('CA-6: `block` recusa (action block) com motivo e correção', block.action === 'block' && /BLOQUEADO/.test(block.message) && /→/.test(block.message), JSON.stringify(block));
const off = evaluateFlowPolicy('off', flowViolations(base));
ok('CA-6: `off` não avalia (action ok, sem mensagem)', off.action === 'ok' && off.message === '');

// ── CA-6: no hook, `warn` permite (exit 0) e `block` recusa (exit 2) ───────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-flow-policy-'));
mkdirSync(path.join(ws, '.harness', 'state'), { recursive: true });
mkdirSync(path.join(ws, '.kiro', 'agents'), { recursive: true });
mkdirSync(path.join(ws, 'spec', 'DEM-042-o-coisa'), { recursive: true });
mkdirSync(path.join(ws, 'src'), { recursive: true });
writeFileSync(path.join(ws, 'spec', 'DEM-042-o-coisa', 'requisito.md'), '---\nid: DEM-042\nestado: rascunho\n---\n', 'utf8');
writeFileSync(path.join(ws, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
for (const [nome, model] of [['orchestrator', 'auto'], ['harness-code', 'modelo-execucao']]) {
  writeFileSync(path.join(ws, '.kiro', 'agents', `${nome}.json`), JSON.stringify({ name: nome, model }), 'utf8');
}
const setMode = (mode) =>
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ flow: { mode } }), 'utf8');
const hook = (evento, agent, payload, env = {}) =>
  spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', ws, '--provider', 'kiro', '--agent', agent], {
    cwd: ws,
    input: JSON.stringify(payload),
    env: { ...process.env, KIRO_SESSION_ID: 'sess-pol', ...env },
  });
const vincula = () => hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'ai spec review DEM-042' } });
// git do workspace: base com um arquivo já alterado ANTES da sessão (CA-7)
git(ws, 'init', '-q');
git(ws, 'config', 'user.email', 't@example.com');
git(ws, 'config', 'user.name', 'T');
git(ws, 'add', '-A');
git(ws, 'commit', '-q', '-m', 'base');
writeFileSync(path.join(ws, 'src', 'preexistente.ts'), 'export const x = 1;\n', 'utf8');

setMode('off');
vincula();
const emOff = hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/a.ts' } });
ok('CA-6: `off` → a escrita é permitida (exit 0)', emOff.status === 0, String(emOff.status));

setMode('warn');
vincula();
const emWarn = hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/a.ts' } });
ok('CA-5: `warn` → escrita permite (exit 0) e avisa no stderr', emWarn.status === 0 && /AVISO do fluxo/.test(emWarn.stderr.toString()), `${emWarn.status} ${emWarn.stderr.toString().slice(0, 120)}`);

setMode('block');
vincula();
const emBlock = hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/a.ts' } });
ok('CA-6: `block` → escrita sem spec aprovada recusa (exit 2)', emBlock.status === 2, String(emBlock.status));
ok('CA-6: a recusa traz motivo e correção', /escrita-sem-spec/.test(emBlock.stderr.toString()) && /→/.test(emBlock.stderr.toString()), emBlock.stderr.toString().slice(0, 200));

// ── CA-7: diff no fim do turno contra o observado ──────────────────────────
hook('agent_end', 'orchestrator', { hook_event_name: 'stop' }); // fecha turno 1: baseline = preexistente
// edita a dentro do hook (observado) e cria b por script (NÃO observado)
hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/a.ts' } });
writeFileSync(path.join(ws, 'src', 'a.ts'), 'export const a = 2;\n', 'utf8');
writeFileSync(path.join(ws, 'src', 'b.ts'), 'export const b = 1;\n', 'utf8'); // script: ninguém viu
const fim = hook('agent_end', 'orchestrator', { hook_event_name: 'stop' });
ok('CA-7: fim do turno aponta o arquivo alterado sem observação (src/b.ts)', /escrita-sem-observacao/.test(fim.stderr.toString()) && /src\/b\.ts/.test(fim.stderr.toString()), fim.stderr.toString().slice(0, 200));
ok('CA-7: o arquivo OBSERVADO (src/a.ts) não é apontado', !/src\/a\.ts/.test(fim.stderr.toString()), fim.stderr.toString().slice(0, 200));
ok('CA-7: arquivo já alterado ANTES da sessão não é atribuído a ela', !/preexistente/.test(fim.stderr.toString()), fim.stderr.toString().slice(0, 200));
ok('CA-7: productChanges lista os de produto e ignora .harness/', productChanges(ws, ['**/*', '!**/*.spec.*']).includes('src/b.ts') && !productChanges(ws, ['**/*']).some((f) => f.startsWith('.harness/')));
ok('CA-7: glob `**/*.spec.*` casa teste e não source', globRegex('**/*.spec.*').test('src/a.spec.ts') && !globRegex('**/*.spec.*').test('src/a.ts'));
// CA-7 multi-repo: a raiz NAO e git, os repos sao subpastas (ex.: sin.frontend) sem falso-positivo
const multi = mkdtempSync(path.join(tmpdir(), 'harness-flow-multi-'));
mkdirSync(path.join(multi, 'repo-a', '.git'), { recursive: true });
mkdirSync(path.join(multi, 'repo-a', 'src'), { recursive: true });
const g2 = (...args) => execFileSync('git', ['-C', path.join(multi, 'repo-a'), ...args], { encoding: 'utf8' });
g2('init', '-q'); g2('config', 'user.email', 't@example.com'); g2('config', 'user.name', 'T');
writeFileSync(path.join(multi, 'repo-a', 'src', 'base.ts'), 'export const b = 1;\n', 'utf8');
g2('add', '-A'); g2('commit', '-q', '-m', 'base');
writeFileSync(path.join(multi, 'repo-a', 'src', 'novo.ts'), 'export const n = 1;\n', 'utf8');
const pc = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(path.join(RAIZ, 'dist', 'hooks', 'FlowPolicy.js'))}).then(m=>console.log(JSON.stringify(m.productChanges(${JSON.stringify(multi)}, ['**/*', '!**/*.spec.*']))))`], { encoding: 'utf8' });
ok('CA-7 multi-repo: raiz sem git resolve os repos filhos, com prefixo e sem stderr', JSON.parse(pc.stdout.trim()).includes('repo-a/src/novo.ts') && pc.stderr === '', `${pc.stdout.trim()} | ${pc.stderr.slice(0, 80)}`);
rmSync(multi, { recursive: true, force: true });

rmSync(ws, { recursive: true, force: true });

// ── MON-010 CA-3: `ai build review` no chat (delega) NÃO é revisao-propria ──
{
  const wa = mkdtempSync(path.join(tmpdir(), 'harness-flow-rv-'));
  mkdirSync(path.join(wa, '.harness', 'state'), { recursive: true });
  mkdirSync(path.join(wa, '.kiro', 'agents'), { recursive: true });
  mkdirSync(path.join(wa, 'spec', '73737-x'), { recursive: true });
  mkdirSync(path.join(wa, 'src'), { recursive: true });
  writeFileSync(path.join(wa, '.harness', 'context.json'), JSON.stringify({ flow: { mode: 'warn' } }), 'utf8');
  writeFileSync(path.join(wa, 'spec', '73737-x', 'requisito.md'), '---\nid: 73737\nestado: aprovado\n---\n', 'utf8');
  writeFileSync(path.join(wa, 'src', 'f.ts'), 'export const a = 1;\n', 'utf8');
  for (const [nome, model] of [['orchestrator', 'auto'], ['harness-review', 'm-r'], ['harness-code', 'm-c']]) {
    writeFileSync(path.join(wa, '.kiro', 'agents', `${nome}.json`), JSON.stringify({ name: nome, model }), 'utf8');
  }
  const h = (evento, agent, payload, env = {}) =>
    spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', wa, '--provider', 'kiro', '--agent', agent], {
      cwd: wa,
      input: JSON.stringify(payload),
      env: { ...process.env, KIRO_SESSION_ID: 'sess-rv', ...env },
    });
  // o chat escreve produto (vincula à demanda 73737 e marca wroteProduct)
  h('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/f.ts' } });
  // roda ai build review (delega aos revisores) -> NÃO pode virar revisao-propria
  const r = h('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'ai build review 73737 --spec 73737' } });
  ok('MON-010 CA-3: `ai build review` no chat não emite revisao-propria', !/revisao-propria/.test(r.stderr.toString()), r.stderr.toString().slice(0, 160));
  // o próprio agente de etapa review (harness-review) revisando → É revisao-propria só se ele também escreveu;
  // aqui só garante que o estado `ranReview` não liga pelo comando
  ok('MON-010 CA-3: `ai build review` não vira revisão do próprio chat', r.status === 0, String(r.status));
  // delegação a harness-review via subagent liga delegatedStage (CA-4)
  h('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'use_subagent', tool_input: { command: 'InvokeSubagents', content: { subagents: [{ agent_name: 'harness-review', query: 'revise' }] } } });
  let st;
  try { st = JSON.parse((await import('node:fs')).readFileSync(path.join(wa, '.harness', 'state', 'flow', 'sess-rv.json'), 'utf8')); } catch { st = null; }
  ok('MON-010 CA-4: delegação a agente de etapa liga delegatedStage', st?.delegatedStage === true, JSON.stringify(st));
  rmSync(wa, { recursive: true, force: true });
}

// ── MON-010 CA-5: 1 alerta por ocorrência (regra+etapa), não um por evento ──
{
  const wb = mkdtempSync(path.join(tmpdir(), 'harness-flow-ded-'));
  mkdirSync(path.join(wb, '.harness', 'state'), { recursive: true });
  mkdirSync(path.join(wb, '.kiro', 'agents'), { recursive: true });
  mkdirSync(path.join(wb, 'spec', '90001-rascunho'), { recursive: true });
  mkdirSync(path.join(wb, 'src'), { recursive: true });
  writeFileSync(path.join(wb, '.harness', 'context.json'), JSON.stringify({ flow: { mode: 'warn' } }), 'utf8');
  writeFileSync(path.join(wb, 'spec', '90001-rascunho', 'requisito.md'), '---\nid: 90001\nestado: rascunho\n---\n', 'utf8');
  writeFileSync(path.join(wb, '.kiro', 'agents', 'orchestrator.json'), JSON.stringify({ name: 'orchestrator', model: 'auto' }), 'utf8');
  const log = path.join(wb, '.harness', 'logs', 'events.jsonl');
  const h = (evento, agent, payload) =>
    spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', wb, '--provider', 'kiro', '--agent', agent], {
      cwd: wb,
      input: JSON.stringify(payload),
      env: { ...process.env, HARNESS_HOME: path.join(wb, '.hh'), KIRO_SESSION_ID: 'sess-ded' },
    });
  h('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'ai spec review 90001' } });
  // 3 edições em produto sem spec aprovada: só o 1º evento deve alertar (1 por ocorrência)
  for (let i = 0; i < 3; i++) h('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'write', tool_input: { path: 'src/a.ts' } });
  let alertas = 0;
  try { alertas = (await import('node:fs')).readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"alerta:')).length; } catch { alertas = -1; }
  ok('MON-010 CA-5: 3 edições seguidas → 1 alerta por ocorrência (não 3)', alertas === 1, String(alertas));
  rmSync(wb, { recursive: true, force: true });
}

rmSync(process.env.HARNESS_HOME, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-flow-policy: tudo ok');
  process.exit(0);
}
console.error('  FAIL flow-policy:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
