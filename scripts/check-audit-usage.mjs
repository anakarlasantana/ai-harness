#!/usr/bin/env node
/**
 * check-audit-usage.mjs — o custo da auditoria é atribuído à etapa `audit`.
 *
 * DEFEITO QUE ORIGINOU (US 70691, 16/12/2026): 521,68 créditos da auditoria, 100%
 * `nao-atribuido`, porque o turno da sessão não caía em nenhuma janela e o
 * modelo era `auto`. Aqui provamos o caminho:
 *   1. `.harness/audit/windows.json` é lido por `loadWindows(root)`;
 *   2. `atribuirEtapa(turnos, janelas)` devolve `etapa: 'audit'` e
 *      `atribuicao: 'execucao'` para o turno dentro da janela;
 *   3. `resumirUso` lista `audit` em `porEtapa` (não `nao-atribuido`);
 *   4. turno fora da janela continua `nao-atribuido` (não chuta);
 *   5. mutação: sem o arquivo, `loadWindows` devolve [] e o turno volta a `nao-atribuido`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { atribuirEtapa, loadWindows, resumirUso } = await import(path.join(RAIZ, 'dist', 'core', 'KiroUsage.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const turno = (fim, creditos = 10) => ({
  sessao: 's1',
  cwd: '/w',
  modelo: 'auto',
  creditos,
  requisicoes: 3,
  tokens: { entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0 },
  fim,
});

// ── 1. loadWindows lê a janela gravada pelo --agentes ───────────────────────
const root = mkdtempSync(path.join(tmpdir(), 'harness-audit-usage-'));
mkdirSync(path.join(root, '.harness', 'audit'), { recursive: true });
writeFileSync(
  path.join(root, '.harness', 'audit', 'windows.json'),
  JSON.stringify([{ etapa: 'audit', persona: 'audit', inicio: '2026-12-16T10:00:00Z', fim: '2026-12-16T10:30:00Z' }]),
);
const janelas = loadWindows(root);
ok('loadWindows lê 1 janela', janelas.length === 1, String(janelas.length));
ok('janela tem etapa audit', janelas[0]?.etapa === 'audit', janelas[0]?.etapa);

// ── 2. atribuirEtapa: turno dentro da janela vira audit/execucao ──────────
const dentro = turno('2026-12-16T10:15:00Z');
const fora = turno('2026-12-16T12:00:00Z');
const atribuidos = atribuirEtapa([dentro, fora], janelas);
ok('turno dentro da janela tem etapa audit', atribuidos[0]?.etapa === 'audit', atribuidos[0]?.etapa);
ok('turno dentro da janela tem atribuicao execucao', atribuidos[0]?.atribuicao === 'execucao', atribuidos[0]?.atribuicao);
ok('turno fora da janela continua nao-atribuido', atribuidos[1]?.etapa === 'nao-atribuido', atribuidos[1]?.etapa);

// ── 3. resumirUso lista audit em porEtapa ──────────────────────────────────
const uso = resumirUso(atribuidos, { semMetering: 0, ilegiveis: 0 });
const audit = uso.porEtapa.find((e) => e.etapa === 'audit');
ok('porEtapa tem audit', Boolean(audit), JSON.stringify(uso.porEtapa));
ok('audit soma o crédito do turno', audit?.creditos === 10, String(audit?.creditos));

// ── 4. mutação: sem o arquivo -> loadWindows [] -> não atribui ─────────────
rmSync(path.join(root, '.harness', 'audit', 'windows.json'));
const semJanela = loadWindows(root);
ok('mutação: sem windows.json -> []', semJanela.length === 0);
const semAtrib = atribuirEtapa([dentro], semJanela);
ok('mutação: sem janela o turno volta a nao-atribuido', semAtrib[0]?.etapa === 'nao-atribuido', semAtrib[0]?.etapa);

// ── 5. arquivo malformado não quebra ────────────────────────────────────────
writeFileSync(path.join(root, '.harness', 'audit', 'windows.json'), '{quebrado');
ok('windows.json malformado -> [] (não quebra)', loadWindows(root).length === 0);

rmSync(root, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-usage: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-usage: tudo ok');
