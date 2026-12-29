#!/usr/bin/env node
/**
 * check-kiro-agents.mjs — o chat do Kiro não pode cair em `auto`.
 *
 * DEFEITO QUE ORIGINOU (medido): 87% do crédito real do /IN (4.718 de 5.440)
 * estava em turnos `nao-atribuido` com modelo `auto` — o chat sem agente de
 * etapa. `ai ops kiro sync-agents` gera os agentes; este check prova que
 *  1. o parque de agentes cobre TODA etapa de `agents.byStage`;
 *  2. nenhum agente de etapa usa `model: "auto"` (o vazamento);
 *  3. o orquestrador existe e tem `subagent`;
 *  4. mutação negativa: agent e em `auto` → exit 1.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { KiroAgentSync } = await import(path.join(RAIZ, 'dist', 'context', 'KiroAgentSync.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const agents = {
  catalog: ['claude-opus-5.5', 'gpt-5.6-terra', 'qwen3-coder-next', 'glm-5'],
  byStage: {
    spec: { agent: 'project-manager', model: 'claude-opus-5.5', tier: 'strong', effort: 'high' },
    plan: { agent: 'technical-planner', model: 'gpt-5.6-terra', tier: 'strong', effort: 'high' },
    code: { agent: 'developer', model: 'qwen3-coder-next', tier: 'fast', effort: 'low' },
    qa: { agent: 'test-engineer', model: 'glm-5', tier: 'strong', effort: 'medium' },
    audit: { agent: 'test-engineer', model: 'glm-5', tier: 'strong', effort: 'medium' },
    debrief: { agent: 'code-reviewer', model: 'qwen3-coder-next', tier: 'fast', effort: 'low' },
  },
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-agents-'));
const dir = path.join(ws, '.kiro', 'agents');
mkdirSync(dir, { recursive: true });
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, agents }),
  'utf8',
);

// 1. Sync gera os agentes; check passa
const sync = new KiroAgentSync(agents, { workspaceRoot: ws });
for (const f of sync.plan()) {
  writeFileSync(path.join(dir, f.path), JSON.stringify(f.content, null, 2), 'utf8');
  if (f.promptFile) {
    const p = path.join(dir, f.promptFile.path);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, f.promptFile.content, 'utf8');
  }
}

const runCheck = () => {
  try {
    execFileSync(process.execPath, [CLI, 'ops', 'kiro', 'check-agents'], { cwd: ws, stdio: 'pipe' });
    return 0;
  } catch (err) {
    return err.status ?? 1;
  }
};

ok('agentes gerados -> check passa', runCheck() === 0);

// ── 1.1 AUD-002: agente de etapa com especialista tem subagent + availableAgents ─
const specAgent = JSON.parse(readFileSync(path.join(dir, 'harness-spec.json'), 'utf8'));
const specTools = specAgent.tools || [];
ok('AUD-002 spec: tools inclui subagent', specTools.includes('subagent'), JSON.stringify(specTools));
const specAv = (specAgent.toolsSettings || {}).subagent?.availableAgents || [];
ok('AUD-002 spec: availableAgents tem context-gatherer', specAv.includes('context-gatherer'), JSON.stringify(specAv));
ok('AUD-002 spec: availableAgents tem risk-analyst', specAv.includes('risk-analyst'), JSON.stringify(specAv));
ok('AUD-002 spec: availableAgents tem test-engineer', specAv.includes('test-engineer'), JSON.stringify(specAv));
for (const g of ['context-gatherer', 'risk-analyst', 'test-engineer']) {
  ok(`AUD-002 especialista ${g}.json existe na raiz`, readFileSync(path.join(dir, `${g}.json`), 'utf8').length > 0);
}
// PHASE-01A U9 (H10, D12-chat): os agentes só-leitura perdem o `shell`.
for (const g of ['context-gatherer', 'risk-analyst']) {
  const ag = JSON.parse(readFileSync(path.join(dir, `${g}.json`), 'utf8'));
  ok(`U9 (H10): ${g} NÃO tem shell`, !(ag.tools || []).includes('shell'), JSON.stringify(ag.tools));
}
{
  const te = JSON.parse(readFileSync(path.join(dir, 'test-engineer.json'), 'utf8'));
  ok('U9: test-engineer mantém shell (testa)', (te.tools || []).includes('shell'), JSON.stringify(te.tools));
}
const debAgent = JSON.parse(readFileSync(path.join(dir, 'harness-debrief.json'), 'utf8'));
ok('AUD-002 debrief (sem specialists): NÃO ganha subagent', !(debAgent.tools || []).includes('subagent'), JSON.stringify(debAgent.tools));
const codeAgent = JSON.parse(readFileSync(path.join(dir, 'harness-code.json'), 'utf8'));
ok('AUD-007 code (com specialists): ganha subagent', (codeAgent.tools || []).includes('subagent'), JSON.stringify(codeAgent.tools));

// mutação negativa: tirar subagent do agente de etapa reprova o sync
const specPath = path.join(dir, 'harness-spec.json');
const specOrig = readFileSync(specPath, 'utf8');
writeFileSync(specPath, JSON.stringify({ ...JSON.parse(specOrig), tools: ['read', 'write', 'shell'] }, null, 2), 'utf8');
ok('AUD-002 mutação: agente de etapa sem subagent reprova o check', runCheck() === 1, String(runCheck()));
writeFileSync(specPath, specOrig, 'utf8');
ok('AUD-002 restaurado -> check passa', runCheck() === 0);


// 2. mutação negativa: agente de etapa em `auto` reprova
const codeFile = path.join(dir, 'harness-code.json');
const original = readFileSync(codeFile, 'utf8');
writeFileSync(codeFile, JSON.stringify({ ...JSON.parse(original), model: 'auto' }, null, 2), 'utf8');
ok('agente em auto reprova (exit 1)', runCheck() === 1, String(runCheck()));
writeFileSync(codeFile, original, 'utf8');

// 3. mutação negativa: etapa sem agente reprova
rmSync(codeFile);
ok('etapa sem agente reprova', runCheck() === 1, String(runCheck()));
writeFileSync(codeFile, original, 'utf8');

// 4. mutação negativa: orquestrador sem subagent reprova
const orq = path.join(dir, 'harness-orchestrator.json');
const orqOriginal = readFileSync(orq, 'utf8');
writeFileSync(orq, JSON.stringify({ ...JSON.parse(orqOriginal), tools: ['read'] }, null, 2), 'utf8');
ok('orquestrador sem subagent reprova', runCheck() === 1, String(runCheck()));
writeFileSync(orq, orqOriginal, 'utf8');

ok('restaurado -> check passa de novo', runCheck() === 0);

// ── 5. MCP em `tools`: `includeMcpJson` só carrega os servidores; sem `@servidor` o agente não vê a ferramenta ─
const toolsDe = (f) => f.content.tools;
const semMcp = new KiroAgentSync(agents, { workspaceRoot: ws }).plan();
ok('MCP: sem `mcpServers`, nenhum agente ganha @servidor (comportamento anterior)',
  semMcp.every((f) => !toolsDe(f).some((t) => t.startsWith('@'))));

const comMcp = new KiroAgentSync(
  { ...agents, mcpServers: ['azure-devops', '@azure-devops-cni', 'azure-devops'] },
  { workspaceRoot: ws },
).plan();
const porNome = (nome) => comMcp.find((f) => f.name === nome);
ok('MCP: orquestrador recebe @azure-devops e @azure-devops-cni, sem duplicar',
  JSON.stringify(toolsDe(porNome('harness-orchestrator')).filter((t) => t.startsWith('@')))
    === JSON.stringify(['@azure-devops', '@azure-devops-cni']),
  JSON.stringify(toolsDe(porNome('harness-orchestrator'))));
ok('MCP: agente de etapa mantém subagent e ganha @servidor',
  toolsDe(porNome('harness-code')).includes('subagent') && toolsDe(porNome('harness-code')).includes('@azure-devops-cni'),
  JSON.stringify(toolsDe(porNome('harness-code'))));
ok('MCP: especialista do fan-out não ganha MCP (continua read/shell)',
  JSON.stringify(toolsDe(porNome('test-engineer'))) === JSON.stringify(['read', 'shell']),
  JSON.stringify(toolsDe(porNome('test-engineer'))));

const porEtapa = new KiroAgentSync(
  { ...agents, mcpServers: ['azure-devops'], mcpServersByStage: { code: [], qa: ['playwright'] } },
  { workspaceRoot: ws },
).plan();
const t = (nome) => toolsDe(porEtapa.find((f) => f.name === nome));
ok('MCP por etapa: lista vazia em `code` remove o MCP global', !t('harness-code').some((x) => x.startsWith('@')), JSON.stringify(t('harness-code')));
ok('MCP por etapa: `qa` troca a lista global por @playwright',
  t('harness-qa').includes('@playwright') && !t('harness-qa').includes('@azure-devops'), JSON.stringify(t('harness-qa')));
ok('MCP por etapa: etapa sem override herda a lista global', t('harness-spec').includes('@azure-devops'), JSON.stringify(t('harness-spec')));

// o `check-agents` do CLI aceita agentes com @servidor
for (const f of comMcp) writeFileSync(path.join(dir, f.path), JSON.stringify(f.content, null, 2), 'utf8');
ok('MCP: agentes com @servidor passam no check-agents', runCheck() === 0);

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-kiro-agents: tudo ok');
  process.exit(0);
}
console.error('  FAIL kiro agents:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
