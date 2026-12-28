#!/usr/bin/env node
// check-audit-manual-sections — seções manuais (`secoes/*.md`) entram no laudo e no portão (Improvement 73700).
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/audit');
const { readManualSections } = await import(`${dist}/ManualSections.js`);
const { parseWaivers } = await import(`${dist}/AuditGate.js`);

const falhas = [];
const ok = (nome, cond, det = '') => { console.log(`${cond ? '✓' : '✗'} ${nome}${cond ? '' : ` — ${det}`}`); if (!cond) falhas.push(nome); };

const d = mkdtempSync(path.join(os.tmpdir(), 'secoes-'));
ok('sem pasta secoes: nada lido', readManualSections(d).names.length === 0);
mkdirSync(path.join(d, 'secoes'));
writeFileSync(path.join(d, 'secoes', '10-limitacoes.md'), '## Limitações\n\n- `n/a e2e: o repositório não tem suíte e2e versionada`\n');
writeFileSync(path.join(d, 'secoes', '20-decisoes.md'), '## Decisões da usuária\n\n- CT-065 aceito pela usuária.\n\n');
writeFileSync(path.join(d, 'secoes', '30-sem-titulo.md'), 'texto solto sem título\n');
const m = readManualSections(d);
ok('lê as seções na ordem dos arquivos', m.names.join('|') === 'Limitações|Decisões da usuária', JSON.stringify(m.names));
ok('arquivo sem "## Título" é ignorado', !m.names.some((n) => /solto/.test(n)));
ok('corpo sem linhas vazias nas pontas', m.bodies['Decisões da usuária']?.length === 1, JSON.stringify(m.bodies['Decisões da usuária']));
const w = parseWaivers(m.text);
ok('dispensa da seção manual chega ao portão', w.some((x) => /e2e/.test(x.item) && /suíte/.test(x.reason)), JSON.stringify(w));
rmSync(d, { recursive: true, force: true });

if (falhas.length) { console.error(`\ncheck-audit-manual-sections: ${falhas.length} falha(s)`); process.exit(1); }
console.log('\ncheck-audit-manual-sections: tudo ok');
