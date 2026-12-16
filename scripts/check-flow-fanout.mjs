#!/usr/bin/env node
/**
 * check-flow-fanout.mjs — TODO fluxo do harness tem fan-out (AUD-003..AUD-007).
 *
 * DEFEITO QUE ORIGINOU: o fan-out existia só em `audit` (AUD-001) e nas etapas
 * com specialists declarados no CLI. `spec`, `qa`, `code`, `debug`, `design`,
 * etc. rodavam com uma perspectiva só — e no chat Kiro o agente de etapa nem
 * tinha `subagent` (AUD-002).
 *
 * Prova:
 *   1. TODA etapa de STAGE_CONFIG tem >=1 specialist;
 *   2. `ai spec draft` e `ai plan draft` existem (criação da spec/plano pelo modelo);
 *   3. o CLI usa `runFanOut` (a ligação dos specialists ao orquestrador);
 *   4. mutação: uma etapa sem specialists reprova.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { STAGE_CONFIG } = await import(path.join(RAIZ, 'dist', 'context', 'stages.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. toda etapa tem specialist ──────────────────────────────────────────
const semFanout = Object.entries(STAGE_CONFIG).filter(([, v]) => (v.specialists ?? []).length === 0);
ok(
  `todas as ${Object.keys(STAGE_CONFIG).length} etapas têm >=1 specialist`,
  semFanout.length === 0,
  semFanout.map(([k]) => k).join(', '),
);

// ── 2. `ai spec draft` e `ai plan draft` existem ──────────────────────────
const help = (args) => {
  try {
    return execFileSync(process.execPath, [CLI, ...args, '--help'], { encoding: 'utf8' });
  } catch {
    return '';
  }
};
ok('ai spec draft existe', /\bdraft\b/.test(help(['spec'])));
ok('ai plan draft existe', /\bdraft\b/.test(help(['plan'])));

// ── 3. o CLI roteia os specialists para o fan-out ─────────────────────────
const src = readFileSync(path.join(RAIZ, 'dist', 'cli', 'command-registry.js'), 'utf8');
ok('o CLI chama runFanOut', /runFanOut\(/.test(src));
ok('o CLI usa stageCfg.specialists para o fan-out', /stageCfg\.specialists/.test(src));

// ── 4. mutação: etapa sem specialist reprova ──────────────────────────────
const fake = { ...STAGE_CONFIG, fake: { agentPath: 'x', skills: [], persona: 'fake' } };
const falhaFake = Object.entries(fake).filter(([, v]) => (v.specialists ?? []).length === 0).map(([k]) => k);
ok('mutação: etapa sem specialist é detectada', falhaFake.includes('fake'), JSON.stringify(falhaFake));

if (falhas.length > 0) {
  console.error(`\ncheck-flow-fanout: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-flow-fanout: tudo ok');
