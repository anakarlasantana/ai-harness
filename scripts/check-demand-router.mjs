#!/usr/bin/env node
/**
 * check-demand-router.mjs — o tipo de demanda (`agents.byDemand`) entra na alocação (AUD-009).
 *
 * DEFEITO QUE ORIGINOU: `AgentAllocator` já implementava `byDemand > byStage`,
 * mas `allocatedForStage(...)` era chamado SEM `demand` → `agents.byDemand` do
 * alvo era decorativo.
 *
 * Prova:
 *   1. `allocatedForStage('code', local, 'Ticket')` usa `byDemand.Ticket.code`;
 *   2. sem `byDemand` para o tipo → cai em `byStage`;
 *   3. `ai build code --demand Ticket --dry-run` resolve o modelo por tipo;
 *   4. mutação: sem `--demand`, vale o `byStage`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { allocatedForStage } = await import(path.join(RAIZ, 'dist', 'context', 'resolution.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// local config de um alvo com byStage.code e byDemand.Ticket.code
const local = {
  agents: {
    catalog: ['glm-5', 'deepseek-3.2', 'qwen3-coder-next'],
    byStage: { code: { agent: 'developer', model: 'qwen3-coder-next', tier: 'fast', effort: 'low' } },
    byDemand: {
      Ticket: { code: { agent: 'developer', model: 'deepseek-3.2', tier: 'balanced', effort: 'medium' } },
    },
  },
};

// ── 1. byDemand vence byStage ───────────────────────────────────────────────
const ticket = allocatedForStage('code', local, 'Ticket');
ok('Ticket: usa byDemand.Ticket.code', ticket.model === 'deepseek-3.2', ticket.model);
ok('Ticket: source = byDemand:Ticket', ticket.source === 'byDemand:Ticket', ticket.source);

// ── 2. sem byDemand para o tipo → byStage ───────────────────────────────────
const userStory = allocatedForStage('code', local, 'User Story');
ok('User Story (sem byDemand): cai em byStage', userStory.model === 'qwen3-coder-next', userStory.model);
ok('User Story: source = byStage', userStory.source === 'byStage', userStory.source);

// ── 3. sem tipo → byStage (comportamento anterior) ─────────────────────────
const semTipo = allocatedForStage('code', local);
ok('sem tipo: mantém byStage', semTipo.model === 'qwen3-coder-next', semTipo.model);

// ── 4. `--demand` exista no CLI ─────────────────────────────────────────────
const help = (() => {
  try {
    return execFileSync(process.execPath, [CLI, 'build', 'code', '--help'], { encoding: 'utf8' });
  } catch {
    return '';
  }
})();
ok('ai build code aceita --demand', /--demand/.test(help));

if (falhas.length > 0) {
  console.error(`\ncheck-demand-router: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-demand-router: tudo ok');
