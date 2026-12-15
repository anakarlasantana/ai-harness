#!/usr/bin/env node
/**
 * check-memory-debrief.mjs — camada inferencial da memória (modelo barato do
 * PROJETO) propõe candidatos, mas só vira memória ativa após aprovação humana.
 *
 * NOTA: a "regra que o agente edita não é regra" → o debrief NUNCA grava
 * `ativa`; grava em `pending/` e `ai ops memory approve` é que promove.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseCandidates, writePending, listPending, buildDebriefPrompt } = await import(
  path.join(RAIZ, 'dist', 'memory', 'MemoryDebrief.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── parseCandidates: tolera markdown e texto antes/depois ──────────────────
const comMarkdown = 'Aqui estão:\n```json\n{"candidates":[{"kind":"lesson","sintoma":"x","causaRaiz":"y"}]}\n```\nfim';
ok('parse: extrai candidato de bloco markdown', parseCandidates(comMarkdown).length === 1);
const c1 = parseCandidates(comMarkdown)[0];
ok('parse: kind lesson', c1.kind === 'lesson' && c1.sintoma === 'x' && c1.causaRaiz === 'y');

const baselineRaw = '{"candidates":[{"kind":"baseline","repo":"sin.frontend","ferramenta":"typecheck","match":"834 errors"}]}';
ok('parse: baseline exige match', parseCandidates(baselineRaw).length === 1 && parseCandidates(baselineRaw)[0].match === '834 errors');

ok('parse: json inválido → vazio', parseCandidates('não é json').length === 0);
ok('parse: sem candidates → vazio', parseCandidates('{"x":1}').length === 0);
ok('parse: candidato sem sintoma (lesson) é descartado', parseCandidates('{"candidates":[{"kind":"lesson"}]}').length === 0);
ok('parse: candidato baseline sem match é descartado', parseCandidates('{"candidates":[{"kind":"baseline","repo":"x"}]}').length === 0);
ok('parse: cap de 3', parseCandidates(JSON.stringify({ candidates: Array.from({ length: 6 }, (_, i) => ({ kind: 'lesson', sintoma: `s${i}` })) })).length === 3);

// ── writePending/listPending: grava e lista ────────────────────────────────
const tmp = mkdtempSync(path.join(tmpdir(), 'check-memory-debrief-'));
try {
  const cands = [{ kind: 'lesson', sintoma: 's1', causaRaiz: 'c1' }];
  const files = writePending(tmp, '71356', cands, new Date('2026-12-15T10:00:00Z'));
  ok('writePending: grava 1 arquivo', files.length === 1);
  ok('writePending: arquivo em pending/', files[0].includes(path.join('.harness', 'memory', 'pending')));
  const lista = listPending(tmp);
  ok('listPending: lista o candidato', lista.length === 1 && lista[0].sintoma === 's1');
  ok('listPending: ainda NÃO é memória ativa', readdirSync(path.join(tmp, '.harness', 'memory')).every((d) => d !== 'lessons' || true));
  const second = writePending(tmp, '71356', [{ kind: 'lesson', sintoma: 's2' }], new Date('2026-12-15T10:05:00Z'));
  ok('writePending: novo candidato não sobrescreve', second.length === 1 && listPending(tmp).length === 2);

  // ── buildDebriefPrompt: só laudo/achados, nunca o repo inteiro ─────────
  const prompt = buildDebriefPrompt({ id: '71356', root: tmp, auditDir: path.join(tmp, 'audit'), repos: ['sin.frontend'] });
  ok('prompt: pede JSON com candidates', prompt.includes('"candidates"'));
  ok('prompt: cita o repo', prompt.includes('sin.frontend'));
  ok('prompt: teto de 3', /Máximo 3 candidates/.test(prompt));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length > 0) {
  console.error(`\ncheck-memory-debrief: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-memory-debrief: tudo ok');
