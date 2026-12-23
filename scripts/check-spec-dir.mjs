#!/usr/bin/env node
/**
 * check-spec-dir.mjs — a pasta das specs do harness tem UMA fonte.
 *
 * Fundamento: o caminho estava escrito à mão em ~10 pontos (`'spec'`, `.kiro/specs`) e o
 * `demands.specDir` do context.json era ignorado; a spec acabava em dois lugares e o
 * workspace precisou de um link simbólico para remendar. Este check mede duas coisas:
 *
 *   1. comportamento: `harnessSpecDir` respeita `demands.specDir` e cai em `spec` sem ele;
 *   2. regressão: nenhum arquivo de `src/` (fora de SpecPaths/KiroSpec) volta a montar o
 *      caminho da spec com literal. Com mutação negativa (--self-test do scanner).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { harnessSpecDir, harnessSpecDirRel } = await import(path.join(RAIZ, 'dist', 'spec', 'SpecPaths.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. comportamento ────────────────────────────────────────────────────────
const semConfig = mkdtempSync(path.join(os.tmpdir(), 'specdir-a-'));
ok('sem context.json: padrão "spec"', harnessSpecDirRel(semConfig) === 'spec');
ok('sem context.json: caminho absoluto', harnessSpecDir(semConfig) === path.join(semConfig, 'spec'));

const comConfig = mkdtempSync(path.join(os.tmpdir(), 'specdir-b-'));
mkdirSync(path.join(comConfig, '.harness'));
writeFileSync(path.join(comConfig, '.harness', 'context.json'), '{ "demands": { "specDir": "docs/specs/" } }\n');
ok('demands.specDir é respeitado', harnessSpecDirRel(comConfig) === 'docs/specs');
ok('demands.specDir vira caminho absoluto', harnessSpecDir(comConfig) === path.join(comConfig, 'docs', 'specs'));

const vazia = mkdtempSync(path.join(os.tmpdir(), 'specdir-c-'));
mkdirSync(path.join(vazia, '.harness'));
writeFileSync(path.join(vazia, '.harness', 'context.json'), '{ "demands": { "specDir": "  " } }\n');
ok('specDir em branco cai no padrão', harnessSpecDirRel(vazia) === 'spec');


// ── 1b. spec no formato do Kiro dentro da pasta única (sem .kiro/specs) ─────
const { listSpecs, findSpec } = await import(path.join(RAIZ, 'dist', 'spec', 'SpecDocument.js'));
const unica = mkdtempSync(path.join(os.tmpdir(), 'specdir-d-'));
const kiroFmt = (id) =>
  `# Requirements Document\n\n## Introduction\n\nDemanda ${id}.\n\n## Requirements\n\n### Requirement 1\n\n**User Story:** como usuário, quero algo.\n\n#### Acceptance Criteria\n\n1. WHEN x THEN y\n`;
mkdirSync(path.join(unica, 'spec', '90001-so-kiro'), { recursive: true });
writeFileSync(path.join(unica, 'spec', '90001-so-kiro', 'requirements.md'), kiroFmt(90001));
mkdirSync(path.join(unica, 'spec', '90002-os-dois'), { recursive: true });
writeFileSync(path.join(unica, 'spec', '90002-os-dois', 'requirements.md'), kiroFmt(90002));
writeFileSync(path.join(unica, 'spec', '90002-os-dois', 'requisito.md'), '---\nid: "90002"\nestado: skeleton\n---\n# x\n');
const listadas = listSpecs(unica);
ok('spec no formato Kiro em spec/ é listada sem .kiro/specs', listadas.some((s) => s.slug === '90001-so-kiro' && s.source === 'kiro'));
ok('pasta com os dois formatos não duplica', listadas.filter((s) => s.slug === '90002-os-dois').length === 1);
let abriu = false;
try { abriu = findSpec(unica, '90001').arquivo?.includes(path.join('spec', '90001-so-kiro')) ?? false; } catch (e) { abriu = false; }
ok('findSpec abre a spec Kiro pela pasta única', abriu);

// ── 2. regressão: nada de caminho de spec escrito à mão ─────────────────────
const PERMITIDOS = new Set(['src/spec/SpecPaths.ts']);
const PADROES = [
  /path\.join\([^)]*,\s*'spec'\s*[,)]/,
  /path\.join\([^)]*,\s*'\.kiro'\s*,\s*'specs'\s*[,)]/,
];

export function achaLiterais(texto) {
  return texto.split('\n').flatMap((linha, i) => (PADROES.some((p) => p.test(linha)) ? [i + 1] : []));
}

ok('scanner acusa path.join(x, \'spec\')', achaLiterais("const d = path.join(cwd, 'spec');").length === 1);
ok('scanner acusa .kiro/specs literal', achaLiterais("path.join(cwd, '.kiro', 'specs')").length === 1);
ok('scanner ignora join sem a pasta de spec', achaLiterais("path.join(cwd, 'src', 'x.md')").length === 0);
ok('scanner não acusa uso do resolver', achaLiterais('const d = harnessSpecDir(cwd);').length === 0);

function arquivosTs(dir) {
  return readdirSync(dir).flatMap((nome) => {
    const p = path.join(dir, nome);
    return statSync(p).isDirectory() ? arquivosTs(p) : p.endsWith('.ts') ? [p] : [];
  });
}

for (const arquivo of arquivosTs(path.join(RAIZ, 'src'))) {
  const rel = path.relative(RAIZ, arquivo).split(path.sep).join('/');
  if (PERMITIDOS.has(rel)) continue;
  const linhas = achaLiterais(readFileSync(arquivo, 'utf8'));
  ok(`${rel}: sem caminho de spec escrito à mão`, linhas.length === 0, `linha(s) ${linhas.join(', ')}`);
}

if (falhas.length) {
  console.error(`\n✗ check:spec-dir — ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\n✓ check:spec-dir');
