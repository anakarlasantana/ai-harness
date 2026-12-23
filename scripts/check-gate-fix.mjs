#!/usr/bin/env node
/**
 * check-gate-fix.mjs — toda pendência do portão diz como corrigir.
 *
 * Mensagem de sensor com instrução de correção é o que deixa o agente se corrigir sem humano
 * (Böckeler, "positive prompt injection"). `GATE_FIX` é `Record<GateKind, …>`: família nova sem
 * correção não compila. Este check prova o resto: nenhuma correção vazia, toda pendência sai com
 * `fix`, a correção própria do item vence a da família, e o render mostra a linha.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { GATE_FIX, evaluateGate, renderGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));

// famílias declaradas no tipo GateKind (fonte), comparadas às chaves de GATE_FIX
const fonte = readFileSync(path.join(RAIZ, 'src', 'audit', 'AuditGate.ts'), 'utf8');
const tipo = /export type GateKind =([\s\S]*?);/.exec(fonte)?.[1] ?? '';
const familias = [...tipo.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
ok('GateKind lido da fonte', familias.length >= 18, String(familias.length));
for (const f of familias) ok(`família ${f} tem correção não vazia`, typeof GATE_FIX[f] === 'string' && GATE_FIX[f].length >= 15);

const matrix = { totalCaptures: 0, gaps: [], captures: [], inspected: 0 };
const r = evaluateGate({
  plan: null, laudo: 'termina com pergunta?', matrix, reportedCases: [], requiredSections: ['## Portão'], executed: false, uiCases: [], waived: [],
  packageGate: { required: true, state: 'missing', detail: 'x' },
  weakenedGaps: [{ subject: 'weakened:a', detail: 'd', fix: 'CORRECAO-PROPRIA' }],
  verdictGate: { required: true, agrees: false, detail: 'd' },
  reviewGaps: [{ subject: 'review:x', detail: 'd' }],
});
ok('o cenário gera várias famílias', new Set(r.gaps.map((g) => g.kind)).size >= 5, [...new Set(r.gaps.map((g) => g.kind))].join(','));
ok('toda pendência sai com fix', r.gaps.every((g) => typeof g.fix === 'string' && g.fix.length > 0));
ok('correção própria do item vence a da família', r.gaps.find((g) => g.kind === 'weakened')?.fix === 'CORRECAO-PROPRIA');
const render = renderGate(r);
ok('render: uma linha "como corrigir" por pendência', (render.match(/como corrigir:/g) ?? []).length === r.gaps.length);

if (falhas.length) { console.error(`\n✗ check:gate-fix — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:gate-fix');
