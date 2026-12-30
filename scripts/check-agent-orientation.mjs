#!/usr/bin/env node
/**
 * check-agent-orientation.mjs — a orientação de afunilamento é FONTE ÚNICA e
 * chega a todos os montadores de prompt (chat Kiro, chat Cline, umbrella, plano
 * interno, fluxo `ai run step`).
 *
 * Regra do repositório: orientação é portão (check), não prosa espalhada.
 * Reprova se: o módulo perde o funil/regras; algum montador deixa de usar o
 * módulo (ou volta a duplicar o literal); o texto de orientação cita provedor
 * (genérico é obrigatório).
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const c = checker('check-agent-orientation');
const MOD = path.join(RAIZ, 'src', 'context', 'AgentOrientation.ts');

c.ok('módulo AgentOrientation existe (fonte única)', existsSync(MOD));
const src = existsSync(MOD) ? readFileSync(MOD, 'utf8') : '';

// o funil fala das capacidades do harness (e não de provedor)
c.ok('funil cita knowledge show + graphify query', /knowledge show/.test(src) && /graphify query/.test(src));
// O funil é do EXPORT `FUNNEL` (não só comentário) — importado do dist.
const { FUNNEL, RULES, orientationFor } = await import(path.join(RAIZ, 'dist', 'context', 'AgentOrientation.js'));
const funil = FUNNEL.join(' ');
c.ok('FUNNEL (export) cita knowledge show + graphify query', /knowledge show/.test(funil) && /graphify query/.test(funil));
c.ok('FUNNEL (export) cita repo_map + tools_search', /repo_map/.test(funil) && /tools_search/.test(funil));
c.ok('RULES (export) tem as regras (worktree/escopo, prova, não editar, não commitar)', RULES.length >= 4 && RULES.some((r) => /worktree|escopo/.test(r)) && RULES.some((r) => /sa[ií]da real/.test(r)) && RULES.some((r) => /AGENTS\.md/.test(r)) && RULES.some((r) => /commit/.test(r)));
c.ok('orientationFor() devolve o funil + as regras', orientationFor().includes('knowledge show') && orientationFor().includes('worktree'));
c.ok('texto de orientação NÃO cita provedor (genérico)', !/\b(kiro|cline|claude|openai)\b/i.test(src));

// todos os montadores de prompt USAM o módulo
const USAM = [
  'src/context/KiroAgentSync.ts',
  'src/context/ClineAgentSync.ts',
  'src/context/UmbrellaSync.ts',
  'src/context/ContextAssembler.ts',
  'src/cli/run-commands.ts',
];
for (const rel of USAM) {
  const f = path.join(RAIZ, rel);
  const txt = existsSync(f) ? readFileSync(f, 'utf8') : '';
  c.ok(`${rel} usa AgentOrientation`, /AgentOrientation\.js|orientationFor|orientationOneLiner|FUNNEL/.test(txt));
  // e não deve voltar a duplicar o literal do funil
  c.ok(`${rel} não duplica o literal do funil`, !/antes de ler arquivos,\s*`ai ops knowledge show/.test(txt));
}

// o prompt base do plano interno (core.md) tem o bloco de afunilamento
{
  const core = readFileSync(path.join(RAIZ, 'templates', 'kiro-v5', 'steering', 'core.md'), 'utf8');
  c.ok('core.md orienta o afunilamento', /afunil/i.test(core) && /knowledge show/.test(core));
}

c.end();
