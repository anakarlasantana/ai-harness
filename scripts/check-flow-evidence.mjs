#!/usr/bin/env node
/**
 * check-flow-evidence.mjs — a conversa do chat sabe a DEMANDA e a ETAPA com origem (MON-009).
 *
 * Prova, com mutação negativa:
 *   CA-1  comando `ai` com uma spec existente (ou escrita dentro de `spec/<ID>-*`)
 *         vincula a sessão à demanda; LER outra spec não vincula; sem vínculo o
 *         traceId continua a sessão;
 *   CA-2  a etapa gravada tem origem (`declarada` | `delegada` | `inferida` |
 *         `desconhecida`) e motivo curto; o agente de etapa declara; o `auto`
 *         do orquestrador continua `chat`/`auto`;
 *   CA-3  o comando `shell` é classificado em leitura/escrita/teste/outro, pelo
 *         efeito de maior peso no composto; o texto do comando NÃO vai ao evento.
 *
 * Workspace de fixture com nome neutro; 0 crédito; HARNESS_HOME temporário.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-flow-evidence-'));
process.env.HARNESS_HOOK_NO_DASHBOARD = '1';
delete process.env.HARNESS_EVENT_SOURCE;

const { demandFromCommand, demandFromPath, knownSpecIds, linkDemand, linkedDemand } = await import(
  path.join(RAIZ, 'dist', 'hooks', 'SessionDemand.js')
);
const { classifyShellCommand } = await import(path.join(RAIZ, 'dist', 'hooks', 'ShellCommandClass.js'));
const { evidenciaDeEtapa, etapaDoComandoAi } = await import(path.join(RAIZ, 'dist', 'hooks', 'HarnessHook.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

// Workspace "real" fora do tmp do sistema (lá o evento seria `test`).
const CACHE = path.join(RAIZ, 'node_modules', '.cache-harness-flow');
mkdirSync(CACHE, { recursive: true });
const ws = mkdtempSync(path.join(CACHE, 'alvo-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
mkdirSync(path.join(ws, '.kiro', 'agents'), { recursive: true });
mkdirSync(path.join(ws, 'spec', 'DEM-042-o-coisa'), { recursive: true });
mkdirSync(path.join(ws, 'spec', 'OUTRA-777'), { recursive: true });
writeFileSync(path.join(ws, 'spec', 'DEM-042-o-coisa', 'requisito.md'), '---\nid: DEM-042\nestado: aprovado\n---\n', 'utf8');
writeFileSync(path.join(ws, 'spec', 'OUTRA-777', 'requisito.md'), '---\nid: OUTRA-777\nestado: rascunho\n---\n', 'utf8');
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ umbrella: { providers: ['kiro'] } }), 'utf8');
for (const [nome, model] of [['orchestrator', 'auto'], ['harness-code', 'modelo-execucao'], ['harness-spec', 'modelo-spec']]) {
  writeFileSync(path.join(ws, '.kiro', 'agents', `${nome}.json`), JSON.stringify({ name: nome, model }), 'utf8');
}

const hook = (evento, agent, payload, env = {}) =>
  spawnSync(process.execPath, [CLI, 'ops', 'hook', evento, '--cwd', ws, '--provider', 'kiro', ...(agent ? ['--agent', agent] : [])], {
    cwd: ws,
    input: JSON.stringify(payload),
    env: { ...process.env, ...env },
  });

// ── CA-1: vínculo só por evidência ─────────────────────────────────────────
const conhecidos = knownSpecIds(ws);
ok('CA-1: acha a spec existente (DEM-042) e não inventa', conhecidos.has('DEM-042') && !conhecidos.has('NADA-1'));
ok('CA-1: comando ai com a spec existente vincula', demandFromCommand('ai spec review DEM-042', conhecidos).includes('DEM-042'));
ok('CA-1: comando ai com spec inexistente não vincula', demandFromCommand('ai spec review NAO-EXISTE', conhecidos).length === 0);
ok('CA-1: `spec list`/`--help` não vinculam', demandFromCommand('ai spec list', conhecidos).length === 0 && demandFromCommand('ai spec --help DEM-042', conhecidos).length === 0);
ok('CA-1: escrita no caminho da spec vincula', demandFromPath(ws, 'spec/DEM-042-o-coisa/requisito.md', conhecidos) === 'DEM-042');
ok('CA-1: fora da pasta da spec não vincula', demandFromPath(ws, 'src/x.ts', conhecidos) === null);
// mutação negativa: ler outra spec não vincula; escrever no requisito vincula
linkDemand(ws, 'sess-1', 'DEM-042');
ok('CA-1: vínculo gravado e lido', linkedDemand(ws, 'sess-1') === 'DEM-042');
const evLeitura = { KIRO_SESSION_ID: 'sess-nova' };
hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'read', tool_input: { operations: [{ path: 'spec/OUTRA-777/requisito.md' }] } }, evLeitura);
ok('CA-1: LER outra spec não vincula a sessão', linkedDemand(ws, 'sess-nova') === null);
hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'read', tool_input: { operations: [{ path: 'spec/DEM-042-o-coisa/requisito.md' }] } }, evLeitura);
ok('CA-1: LER a spec existente também não vincula (sem comando/write)', linkedDemand(ws, 'sess-nova') === null);
hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'ai spec review DEM-042' } }, evLeitura);
ok('CA-1: comando ai vincula a sessão à demanda', linkedDemand(ws, 'sess-nova') === 'DEM-042');
const central = JSON.parse(readFileSync(path.join(process.env.HARNESS_HOME, 'logs', 'events.jsonl'), 'utf8').trim().split('\n').at(-1));
ok('CA-1: evento seguinte leva traceId da demanda e sessionId da conversa', central.traceId === 'DEM-042' && central.sessionId === 'sess-nova', `${central.traceId}/${central.sessionId}`);

// ── CA-2: etapa com origem e motivo ─────────────────────────────────────────
const e1 = evidenciaDeEtapa({ papel: { squad: 'code', stage: 'code' }, agente: 'harness-code', payload: {}, normalizado: 'user_prompt_submit', ferramenta: '', propagaAoFilho: false, fase: 'thinking' });
ok('CA-2: agente de etapa → declarada', e1.squad === 'code' && e1.stageOrigin === 'declarada' && /agente/.test(e1.stageWhy ?? ''), JSON.stringify(e1));
const e2 = evidenciaDeEtapa({ papel: { squad: 'chat' }, agente: 'orchestrator', payload: { tool_input: { command: 'npm run check' } }, normalizado: 'tool_call', ferramenta: 'shell', propagaAoFilho: false, fase: 'testing' });
ok('CA-2: comando de teste no chat → inferida qa', e2.squad === 'qa' && e2.stageOrigin === 'inferida', JSON.stringify(e2));
const e3 = evidenciaDeEtapa({ papel: { squad: 'chat' }, agente: 'orchestrator', payload: { tool_input: { command: 'ls src' } }, normalizado: 'tool_call', ferramenta: 'shell', propagaAoFilho: false, fase: 'reading' });
ok('CA-2: leitura no chat → chat inferida (não vira qa)', e3.squad === 'chat' && e3.stageOrigin === 'inferida' && e3.stageWhy === 'leitura', JSON.stringify(e3));
const e4 = evidenciaDeEtapa({ papel: { squad: 'chat' }, agente: 'orchestrator', payload: { tool_input: { command: 'ai build code 1 --spec 2' } }, normalizado: 'tool_call', ferramenta: 'shell', propagaAoFilho: false, fase: 'testing' });
ok('CA-2: comando ai build code → declarada code', e4.squad === 'code' && e4.stageOrigin === 'declarada', JSON.stringify(e4));
const e5 = evidenciaDeEtapa({ papel: { squad: 'chat' }, agente: 'orchestrator', payload: {}, normalizado: 'user_prompt_submit', ferramenta: '', propagaAoFilho: false, fase: 'thinking' });
ok('CA-2: o auto do orquestrador continua chat (sem etapa inventada)', e5.squad === 'chat' && !e5.stageOrigin, JSON.stringify(e5));
ok('CA-2: etapaDoComandoAi lê ai spec/plan/build', etapaDoComandoAi('ai spec new 1 x') === 'spec' && etapaDoComandoAi('ai plan create 1') === 'plan' && etapaDoComandoAi('ai build code 1') === 'code');

// ── CA-3: classe do shell, sem o texto ─────────────────────────────────────
ok('CA-3: `ls src` → reading', classifyShellCommand('ls src') === 'reading');
ok('CA-3: `cat src/a.ts | grep x` → reading', classifyShellCommand('cat src/a.ts | grep x') === 'reading');
ok('CA-3: `npx vitest run` → testing', classifyShellCommand('npx vitest run') === 'testing');
ok('CA-3: `sed -i s/a/b/ src/x.ts` → writing', classifyShellCommand('sed -i s/a/b/ src/x.ts') === 'writing');
ok('CA-3: composto: escrita vence teste', classifyShellCommand('npx vitest run && echo x > src/x.ts') === 'writing');
ok('CA-3: composto: teste vence leitura', classifyShellCommand('cat a.ts && npm test') === 'testing');
ok('CA-3: vazio → other', classifyShellCommand('') === 'other');
hook('tool_call', 'orchestrator', { hook_event_name: 'preToolUse', tool_name: 'shell', tool_input: { command: 'npx vitest run src/segredo-unico.test.ts' } }, { KIRO_SESSION_ID: 'sess-classe' });
const linha = JSON.parse(readFileSync(path.join(process.env.HARNESS_HOME, 'logs', 'events.jsonl'), 'utf8').trim().split('\n').at(-1));
ok('CA-3: evento do shell traz shellClass', linha.shellClass === 'testing' && linha.tool === 'shell', JSON.stringify({ c: linha.shellClass, t: linha.tool }));
ok('CA-3: o texto do comando NÃO vai ao evento', !JSON.stringify(linha).includes('segredo-unico'), JSON.stringify(linha).slice(0, 200));

// ── MON-010 CA-1: id numérico (73737) e `--spec` no vínculo ─────────────────
{
  const wsNum = mkdtempSync(path.join(CACHE, 'alvo-num-'));
  mkdirSync(path.join(wsNum, '.harness'), { recursive: true });
  mkdirSync(path.join(wsNum, 'spec', '73737-esc-nos-modais'), { recursive: true });
  writeFileSync(path.join(wsNum, 'spec', '73737-esc-nos-modais', 'requisito.md'), '---\nid: 73737\nestado: aprovado\n---\n', 'utf8');
  const k = knownSpecIds(wsNum);
  ok('MON-010 CA-1: id numérico 73737 reconhecido', k.has('73737'), [...k].join(','));
  ok('MON-010 CA-1: `ai spec review 73737` vincula', demandFromCommand('ai spec review 73737', k).includes('73737'));
  ok('MON-010 CA-2: `--spec 73737` vincula', demandFromCommand('ai build review T-1 --spec 73737 --repo x', k).includes('73737'));
  ok('MON-010 CA-2: `--spec` inexistente não vincula', demandFromCommand('ai build review T-1 --spec NAO-1', k).length === 0);
  rmSync(wsNum, { recursive: true, force: true });
}

// ── MON-010 CA-6: `npx` e `/tmp` não são escrita de produto ──────────────────
ok('MON-010 CA-6: `npx prettier --check` não é writing', classifyShellCommand('npx prettier --check a.ts') !== 'writing');
ok('MON-010 CA-6: `npx vitest run` continua testing', classifyShellCommand('npx vitest run') === 'testing');
ok('MON-010 CA-6: `sed -i` continua writing', classifyShellCommand('sed -i s/a/b/ x.ts') === 'writing');

rmSync(ws, { recursive: true, force: true });
rmSync(process.env.HARNESS_HOME, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-flow-evidence: tudo ok');
  process.exit(0);
}
console.error('  FAIL flow-evidence:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
