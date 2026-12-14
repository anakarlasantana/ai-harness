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

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-kiro-agents: tudo ok');
  process.exit(0);
}
console.error('  FAIL kiro agents:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
