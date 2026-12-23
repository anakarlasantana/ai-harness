#!/usr/bin/env node
/**
 * check-review-gate.mjs — a revisão dos especialistas entra no portão.
 *
 * Antes: o `--agentes` gravava relatórios que o portão não lia, e na 70691 os relatórios foram
 * gerados por outro agente ("no agent with name developer/security-auditor found. Falling back").
 * Mede: extração do bloco de achados, `status: ok` obrigatório, idade, prioridade bloqueante e a
 * família `review`. Mutação: P2 não bloqueia; política vazia não cobra nada.
 */
import { mkdtempSync, writeFileSync, utimesSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { extractFindingsBlock, evaluateReview, writeAgentReports, FINDINGS_BLOCK_INSTRUCTION } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditFanOut.js'));
const { evaluateGate } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditGate.js'));

const falhas = [];
const ok = (nome, cond, det = '') => (cond ? console.log(`  ok   ${nome}`) : falhas.push(`${nome}${det ? ` — ${det}` : ''}`));
const bloco = (arr) => `Análise...\n\n\`\`\`achados\n${JSON.stringify(arr)}\n\`\`\`\n`;

// ── extração ──
ok('extrai o bloco achados', extractFindingsBlock(bloco([{ prioridade: 'p1', arquivo: 'a.ts', linha: 3, descricao: 'x' }])).findings?.[0]?.prioridade === 'P1');
ok('aceita bloco json como fallback', extractFindingsBlock('```json\n[]\n```').ok === true);
ok('vale o ÚLTIMO bloco achados', extractFindingsBlock(bloco([{ prioridade: 'P0', descricao: 'velho' }]) + bloco([])).findings?.length === 0);
ok('sem bloco: erro legível', extractFindingsBlock('só prosa').ok === false);
ok('JSON inválido: erro legível', /inválido/.test(extractFindingsBlock('```achados\n[{x\n```').error ?? ''));
ok('não-array: erro', extractFindingsBlock('```achados\n{}\n```').ok === false);
ok('a instrução pede o bloco', /achados/.test(FINDINGS_BLOCK_INSTRUCTION) && /P0/.test(FINDINGS_BLOCK_INSTRUCTION));

// ── relatórios reais em disco ──
const dir = mkdtempSync(path.join(os.tmpdir(), 'rev-'));
writeAgentReports(dir, '1', [
  { persona: 'security-auditor', status: 'ok', texto: bloco([{ prioridade: 'P1', arquivo: 'src/a.ts', linha: 9, descricao: 'segredo em log' }]) },
  { persona: 'code-reviewer', status: 'ok', texto: bloco([{ prioridade: 'P2', descricao: 'nome ruim' }]) },
  { persona: 'test-engineer', status: 'erro', texto: 'timeout' },
  { persona: 'architecture-reviewer', status: 'ok', texto: 'sem bloco' },
]);
ok('grava <persona>.achados.json', existsSync(path.join(dir, 'security-auditor.achados.json')));
ok('não grava achados de relatório com erro', !existsSync(path.join(dir, 'test-engineer.achados.json')));

const pol = (required) => ({ required, blockingPriorities: ['P0', 'P1'], maxAgeHours: 72 });
const sec = evaluateReview(dir, pol(['security-auditor']));
ok('P1 bloqueia com arquivo:linha', sec.length === 1 && /src\/a\.ts:9/.test(sec[0].detail), JSON.stringify(sec));
ok('mutação: P2 não bloqueia', evaluateReview(dir, pol(['code-reviewer'])).length === 0);
ok('status erro reprova', /status: ok/.test(evaluateReview(dir, pol(['test-engineer']))[0]?.detail ?? ''));
ok('relatório sem bloco reprova', /bloco/.test(evaluateReview(dir, pol(['architecture-reviewer']))[0]?.detail ?? ''));
ok('persona ausente reprova', /não encontrado/.test(evaluateReview(dir, pol(['adr-reviewer']))[0]?.detail ?? ''));
ok('sem pasta: todas exigidas reprovam', evaluateReview(null, pol(['a', 'b'])).length === 2);
ok('mutação: política vazia não cobra', evaluateReview(null, pol([])).length === 0);
const velho = new Date(Date.now() - 100 * 3600 * 1000);
utimesSync(path.join(dir, 'code-reviewer.md'), velho, velho);
ok('relatório velho reprova', /100h|9\dh|10\dh/.test(evaluateReview(dir, pol(['code-reviewer']))[0]?.detail ?? ''), JSON.stringify(evaluateReview(dir, pol(['code-reviewer']))));
ok('maxAgeHours 0 = sem limite', evaluateReview(dir, { ...pol(['code-reviewer']), maxAgeHours: 0 }).length === 0);

// ── portão ──
const matrix = { totalCaptures: 0, gaps: [], captures: [], inspected: 0 };
const base = { plan: null, laudo: '', matrix, reportedCases: [], requiredSections: [], executed: false, uiCases: [], waived: [] };
const rg = (extra) => evaluateGate({ ...base, ...extra }).gaps.filter((g) => g.kind === 'review');
ok('portão: família review', rg({ reviewGaps: sec }).length === 1);
ok('portão: dispensa com motivo vale', rg({ reviewGaps: sec, waived: [{ item: 'review:security-auditor', reason: 'falso positivo: log é de teste' }] }).length === 0);

if (falhas.length) { console.error(`\n✗ check:review-gate — ${falhas.length} falha(s)`); for (const f of falhas) console.error(`  - ${f}`); process.exit(1); }
console.log('\n✓ check:review-gate');
