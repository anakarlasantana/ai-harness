#!/usr/bin/env node
/**
 * check-cline-agents.mjs — CLN-001: o chat do Cline delega ao harness.
 *
 * O Cline não tem `chat.defaultAgent` (o Kiro tem). O chat abre no modelo do
 * modo; para delegar por etapa, o harness gera:
 *   - `.cline/agents/harness-<etapa>.yaml` com `providerId`/`modelId` próprios
 *     (o subagente usa o do agente — sobrescreve o do chat);
 *   - o bloco ORQUESTRADOR em `.clinerules/harness-roteamento.md` (o arquivo
 *     que o Cline injeta no system prompt, custo 0) mandando delegar ANTES de
 *     responder.
 *
 * Prova CT-001..CT-010 com workspace mkdtemp + CLI `dist/index.js` (0 crédito):
 *   CT-001 gera YAML por etapa com providerId/modelId do contrato
 *   CT-002 bloco ORQUESTRADOR no .clinerules com tabela e "delegue"
 *   CT-003 tabela derivada do byStage (não escrita à mão — muda o contrato e confere)
 *   CT-004 `ai ops cline orchestrator-prompt` imprime o prompt (para `cline -s`)
 *   CT-005 sem clineProviderByStage: YAML sem providerId, check passa
 *   CT-006 mutação: sem bloco ORQUESTRADOR → exit 1
 *   CT-007 mutação: modelId vazio → exit 1
 *   CT-008 mutação: providerId divergente do contrato → exit 1
 *   CT-009 delegationTools do cline inclui spawn_agent
 *   CT-010 artefato: transcript com spawn_agent/harness-* é PASS; sem ele,
 *          o resultado é `nao_verificado` (nunca PASS) — o critério de artefato.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { PROVIDER_HOOKS } = await import(path.join(RAIZ, 'dist', 'context', 'ProviderHookTable.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const agents = {
  catalog: ['claude-sonnet-4-6', 'deepseek-v4-flash', 'deepseek-v4-pro'],
  orchestrator: { model: 'claude-sonnet-4-6' },
  byStage: {
    spec: { agent: 'pm', model: 'claude-sonnet-4-6', tier: 'strong', effort: 'high' },
    plan: { agent: 'tp', model: 'claude-sonnet-4-6', tier: 'strong', effort: 'high' },
    review: { agent: 'cr', model: 'claude-sonnet-4-6', tier: 'strong', effort: 'high' },
    code: { agent: 'dev', model: 'deepseek-v4-flash', tier: 'fast', effort: 'low' },
    qa: { agent: 'te', model: 'deepseek-v4-flash', tier: 'fast', effort: 'medium' },
  },
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-cline-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });

const escreverCtx = (extra = {}) =>
  writeFileSync(
    path.join(ws, '.harness', 'context.json'),
    JSON.stringify({ workspaceRoot: ws, agents, ...extra }),
    'utf8',
  );

const clineProviders = {
  spec: 'anthropic', plan: 'anthropic', review: 'anthropic',
  code: 'openai-compatible', qa: 'openai-compatible',
  orchestrator: 'anthropic',
};

const rodar = (args, cwd = ws) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (err) {
    return { code: err.status ?? 1, out: String(err.stdout ?? '') + String(err.stderr ?? '') };
  }
};

escreverCtx({ clineProviderByStage: clineProviders });
const sync1 = rodar(['ops', 'cline', 'sync-agents', '--emit']);

// ── CT-001: YAML por etapa com providerId/modelId ───────────────────────────
ok('CT-001 sync --emit sai 0', sync1.code === 0, sync1.out.slice(-200));
const codeYaml = path.join(ws, '.cline', 'agents', 'harness-code.yaml');
ok('CT-001 harness-code.yaml existe', existsSync(codeYaml));
if (existsSync(codeYaml)) {
  const t = readFileSync(codeYaml, 'utf8');
  ok('CT-001 harness-code: providerId=openai-compatible', /providerId: openai-compatible/.test(t), t.split('\n').slice(0, 10).join('|'));
  ok('CT-001 harness-code: modelId=deepseek-v4-flash', /modelId: deepseek-v4-flash/.test(t));
  ok('CT-001 harness-code: tem tools', /^tools: \[.+\]/m.test(t));
  ok('CT-001 harness-code: frontmatter + corpo', t.startsWith('---\n') && /\n---\n\n# Etapa code/.test(t));
}
const specYaml = path.join(ws, '.cline', 'agents', 'harness-spec.yaml');
ok('CT-001 harness-spec: providerId=anthropic', existsSync(specYaml) && /providerId: anthropic/.test(readFileSync(specYaml, 'utf8')));

// PHASE-01A U9 (H10, paridade Kiro↔Cline): etapas de revisão sem `bash`.
for (const st of ['qa', 'review', 'debug', 'webperf', 'audit']) {
  const f = path.join(ws, '.cline', 'agents', `harness-${st}.yaml`);
  const t = existsSync(f) ? readFileSync(f, 'utf8') : '';
  const toolsLine = (t.match(/^tools:\s*\[(.+)\]/m)?.[1] ?? '');
  ok(`U9 (paridade): harness-${st} NÃO tem bash`, !/\bbash\b/.test(toolsLine), toolsLine);
}
{
  const t = readFileSync(path.join(ws, '.cline', 'agents', 'harness-code.yaml'), 'utf8');
  const toolsLine = (t.match(/^tools:\s*\[(.+)\]/m)?.[1] ?? '');
  ok('U9 (paridade): harness-code mantém bash', /\bbash\b/.test(toolsLine), toolsLine);
}
ok('CT-001 harness-orchestrator.yaml existe', existsSync(path.join(ws, '.cline', 'agents', 'harness-orchestrator.yaml')));
const orqYaml = readFileSync(path.join(ws, '.cline', 'agents', 'harness-orchestrator.yaml'), 'utf8');
ok('CT-001 orquestrador tem providerId/modelId', /providerId: anthropic/.test(orqYaml) && /modelId: claude-sonnet-4-6/.test(orqYaml));

// ── CT-002: bloco ORQUESTRADOR no .clinerules ────────────────────────────────
const regra = path.join(ws, '.clinerules', 'harness-roteamento.md');
ok('CT-002 .clinerules/harness-roteamento.md existe', existsSync(regra));
const regraTxt = existsSync(regra) ? readFileSync(regra, 'utf8') : '';
ok('CT-002 tem o bloco ORQUESTRADOR (marcadores)', regraTxt.includes('harness:orchestrator:start') && regraTxt.includes('harness:orchestrator:end'));
ok('CT-002 manda delegar antes de responder', /Antes de responder, delegue|delegue/i.test(regraTxt));
ok('CT-002 tabela etapa→agente→modelo→provedor', /\| spec \| `harness-spec` \| claude-sonnet-4-6 \| anthropic \|/.test(regraTxt), regraTxt.slice(0, 0));
ok('CT-002 tabela tem code→openai-compatible', /\| code \| `harness-code` \| deepseek-v4-flash \| openai-compatible \|/.test(regraTxt));
ok('CT-002 idempotente (re-sync não duplica)', (() => {
  rodar(['ops', 'cline', 'sync-agents', '--emit']);
  const t2 = readFileSync(regra, 'utf8');
  return (t2.match(/harness:orchestrator:start/g) ?? []).length === 1;
})());

// ── CT-003: a tabela sai do contrato (não está escrita à mão) ───────────────
const ctxPath = path.join(ws, '.harness', 'context.json');
const ctxOrig = readFileSync(ctxPath, 'utf8');
const ctxMut = JSON.parse(ctxOrig);
ctxMut.agents.byStage.qa = { agent: 'te', model: 'deepseek-v4-pro', tier: 'fast', effort: 'medium' };
writeFileSync(ctxPath, JSON.stringify(ctxMut), 'utf8');
rodar(['ops', 'cline', 'sync-agents', '--emit']);
const regraMut = readFileSync(regra, 'utf8');
ok('CT-003 tabela acompanha o byStage (qa=deepseek-v4-pro)', /\| qa \| `harness-qa` \| deepseek-v4-pro \|/.test(regraMut));
writeFileSync(ctxPath, ctxOrig, 'utf8');
rodar(['ops', 'cline', 'sync-agents', '--emit']);

// ── CT-004: orchestrator-prompt ──────────────────────────────────────────────
const prompt1 = rodar(['ops', 'cline', 'orchestrator-prompt']);
ok('CT-004 orchestrator-prompt sai 0', prompt1.code === 0);
ok('CT-004 prompt tem a tabela e o ciclo', /## Ciclo/.test(prompt1.out) && /\| Etapa \| Agente \(tool\) \|/.test(prompt1.out));
ok('CT-004 prompt manda delegar antes de responder', /delegue/i.test(prompt1.out));
ok('CT-004 prompt não chama modelo (só texto)', prompt1.out.length > 500 && !/api[_-]?key/i.test(prompt1.out));

// ── CT-005: sem clineProviderByStage → herda (modo 1-provedor) ───────────────
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-cline-1p-'));
mkdirSync(path.join(ws2, '.harness'), { recursive: true });
writeFileSync(path.join(ws2, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws2, agents }), 'utf8');
const sync2 = rodar(['ops', 'cline', 'sync-agents', '--emit'], ws2);
ok('CT-005 sync sem providerByStage sai 0', sync2.code === 0, sync2.out.slice(-200));
const codeYaml2 = readFileSync(path.join(ws2, '.cline', 'agents', 'harness-code.yaml'), 'utf8');
ok('CT-005 YAML sem providerId (herda do chat)', !/providerId:/.test(codeYaml2));
ok('CT-005 YAML mantém modelId', /modelId: deepseek-v4-flash/.test(codeYaml2));
const chk2 = rodar(['ops', 'cline', 'check-agents'], ws2);
ok('CT-005 check passa no modo 1-provedor', chk2.code === 0, chk2.out.slice(-300));
rmSync(ws2, { recursive: true, force: true });

// ── CT-011: `clineModelByStage` vence o byStage no modelId (Claude julga, deepseek executa) ──
const ws3 = mkdtempSync(path.join(tmpdir(), 'harness-cline-cm-'));
mkdirSync(path.join(ws3, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws3, '.harness', 'context.json'),
  JSON.stringify({
    workspaceRoot: ws3,
    agents: {
      catalog: ['claude-sonnet-4-6', 'deepseek-v4-flash', 'deepseek-v4-pro'],
      byStage: {
        spec: { agent: 'pm', model: 'deepseek-v4-pro', tier: 'strong', effort: 'high' },
        code: { agent: 'dev', model: 'deepseek-v4-flash', tier: 'fast', effort: 'low' },
      },
    },
    clineProviderByStage: { spec: 'anthropic', code: 'openai-compatible' },
    clineModelByStage: { spec: 'claude-sonnet-4-6' },
  }),
  'utf8',
);
const sync3 = rodar(['ops', 'cline', 'sync-agents', '--emit'], ws3);
ok('CT-011 sync com clineModelByStage sai 0', sync3.code === 0, sync3.out.slice(-200));
const spec3 = readFileSync(path.join(ws3, '.cline', 'agents', 'harness-spec.yaml'), 'utf8');
ok('CT-011 spec: providerId=anthropic', /providerId: anthropic/.test(spec3));
ok('CT-011 spec: modelId=claude-sonnet-4-6 (clineModelByStage vence o byStage)', /modelId: claude-sonnet-4-6/.test(spec3), spec3.split('\n').slice(0, 8).join('|'));
const code3 = readFileSync(path.join(ws3, '.cline', 'agents', 'harness-code.yaml'), 'utf8');
ok('CT-011 code: modelId=deepseek-v4-flash (sem override vale o byStage)', /modelId: deepseek-v4-flash/.test(code3));
const regra3 = readFileSync(path.join(ws3, '.clinerules', 'harness-roteamento.md'), 'utf8');
ok('CT-011 tabela do orquestrador mostra o modelo do Cline', /\| spec \| `harness-spec` \| claude-sonnet-4-6 \| anthropic \|/.test(regra3));
const chk3 = rodar(['ops', 'cline', 'check-agents'], ws3);
ok('CT-011 check passa com clineModelByStage', chk3.code === 0, chk3.out.slice(-300));
const f3 = path.join(ws3, '.cline', 'agents', 'harness-spec.yaml');
writeFileSync(f3, readFileSync(f3, 'utf8').replace('modelId: claude-sonnet-4-6', 'modelId: outro-modelo'), 'utf8');
const chk3m = rodar(['ops', 'cline', 'check-agents'], ws3);
ok('CT-011 mutação: modelId divergente do clineModelByStage reprova', chk3m.code === 1 && /modelId/.test(chk3m.out), chk3m.out.slice(-200));
rmSync(ws3, { recursive: true, force: true });

// ── CT-009: delegationTools do cline inclui spawn_agent ──────────────────────
ok('CT-009 cline.delegationTools inclui spawn_agent', (PROVIDER_HOOKS.cline?.delegationTools ?? []).includes('spawn_agent'), JSON.stringify(PROVIDER_HOOKS.cline?.delegationTools));
ok('CT-009 kiro continua com subagent (regressão)', (PROVIDER_HOOKS.kiro?.delegationTools ?? []).includes('subagent'));

// ── CT-006: mutação — sem bloco ORQUESTRADOR reprova ────────────────────────
const regraBefore = readFileSync(regra, 'utf8');
writeFileSync(regra, regraBefore.replace(/<!-- harness:orchestrator:start -->[\s\S]*<!-- harness:orchestrator:end -->\n?/, ''), 'utf8');
ok('CT-006 mutação: sem bloco ORQUESTRADOR → exit 1', rodar(['ops', 'cline', 'check-agents']).code === 1);
writeFileSync(regra, regraBefore, 'utf8');
ok('CT-006 restaurado → check passa', rodar(['ops', 'cline', 'check-agents']).code === 0);

// ── CT-007: mutação — modelId vazio reprova ─────────────────────────────────
const codeBefore = readFileSync(codeYaml, 'utf8');
writeFileSync(codeYaml, codeBefore.replace(/\nmodelId: .*/, ''), 'utf8');
ok('CT-007 mutação: modelId vazio → exit 1', rodar(['ops', 'cline', 'check-agents']).code === 1);
writeFileSync(codeYaml, codeBefore, 'utf8');

// ── CT-008: mutação — providerId divergente do contrato reprova ─────────────
writeFileSync(codeYaml, codeBefore.replace('providerId: openai-compatible', 'providerId: anthropic'), 'utf8');
ok('CT-008 mutação: providerId divergente → exit 1', rodar(['ops', 'cline', 'check-agents']).code === 1);
writeFileSync(codeYaml, codeBefore, 'utf8');
ok('CT-008 restaurado → check passa', rodar(['ops', 'cline', 'check-agents']).code === 0);

// ── CT-010: artefato de delegação (o chat não pode ignorar) ─────────────────
// PASS só há artefato de delegação (spawn_agent ou tool harness-*). Sem ele,
// o veredito é `nao_verificado` — nunca PASS. O transcript vem do ambiente.
export function classifyTranscript(transcript = '') {
  const delegou = /spawn_agent|\bharness-[a-z-]+\b/.test(String(transcript));
  return delegou ? 'pass' : 'nao_verificado';
}
ok('CT-010 transcript com spawn_agent é PASS', classifyTranscript('{"tool":"spawn_agent"}') === 'pass');
ok('CT-010 transcript com harness-code é PASS', classifyTranscript('tool harness-code chamada') === 'pass');
ok('CT-010 sem evidência é nao_verificado (não PASS)', classifyTranscript('resposta direta sem delegar') === 'nao_verificado');

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-cline-agents: tudo ok');
  process.exit(0);
}
console.error('  FAIL cline agents:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
