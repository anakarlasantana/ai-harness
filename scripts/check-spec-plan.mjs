#!/usr/bin/env node
/**
 * check-spec-plan.mjs — `ai spec new` cria a spec **e** o plano de teste.
 *
 * Fundamento (ADR 0001, docs/adr/0001-plano-de-teste-na-criacao-da-spec.md):
 * o plano é guide; sem este check ele seria só mais um arquivo. O que se prova:
 *
 *   1. `spec new` grava `requisito.md` e `plano-de-teste.md`;
 *   2. o plano gerado é legível pelo `parseTestPlan` (sem erro de formato);
 *   3. o plano gerado tem a coluna `Caminho` e passa no `PathCoverage`;
 *   4. `--sem-plano` respeita quem não quer o arquivo;
 *   5. `--tristes` restringe as categorias tristes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { parseTestPlan } = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));
const { evaluatePathCoverage } = await import(path.join(RAIZ, 'dist', 'audit', 'PathCoverage.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const alvo = mkdtempSync(path.join(tmpdir(), 'harness-spec-plan-'));
const rodar = (...args) =>
  execFileSync(process.execPath, [CLI, 'spec', 'new', ...args, '--dir', alvo], { encoding: 'utf8' });

const pasta = (id) => {
  const dir = path.join(alvo, 'spec');
  const nome = readdirSync(dir).find((n) => n.startsWith(`${id}-`));
  return nome ? path.join(dir, nome) : null;
};

// ── 1. cria os dois arquivos ────────────────────────────────────────────────
rodar('FEAT-001', 'Cadastro', 'de', 'capacidade', '--tipo', 'Improvement');

const dir1 = pasta('FEAT-001');
ok('spec new cria a pasta da spec', dir1 !== null);
ok('requisito.md existe', dir1 !== null && existsSync(path.join(dir1, 'requisito.md')));
ok('plano-de-teste.md existe', dir1 !== null && existsSync(path.join(dir1, 'plano-de-teste.md')));

// ── 2/3. o plano gerado é medível, mas nasce VAZIO ─────────────────────────
if (dir1) {
  const texto = readFileSync(path.join(dir1, 'plano-de-teste.md'), 'utf8');
  const plano = parseTestPlan(texto);

  ok('plano gerado: sem erro de formato', plano.errors.length === 0, JSON.stringify(plano.errors));
  ok('plano gerado: tem a coluna Caminho', plano.hasPathColumn === true);
  ok('plano gerado: é esqueleto (nº mínimo de linhas, sem CT preenchido)', plano.cases.length <= 2, String(plano.cases.length));
  ok(
    'plano gerado: nenhum caso tem conteúdo inventado',
    plano.cases.every((c) => c.title === '' || c.title.length < 2),
    JSON.stringify(plano.cases.map((c) => c.title)),
  );
  ok('plano gerado: primeira linha vazia é feliz', plano.cases[0]?.path === 'feliz', plano.cases[0]?.path);
  ok('plano gerado: segunda linha vazia é triste', plano.cases[1]?.path === 'triste', plano.cases[1]?.path);
  ok('plano gerado: todas as seções do molde', ['Testabilidade', 'Requisitos consolidados', 'Mapa de impacto', 'Abordagem', 'Casos de teste', 'Cenários BDD', 'Limitações'].every((s) => plano.sections.some((x) => x.toLowerCase().includes(s.toLowerCase()))), JSON.stringify(plano.sections));
  ok('plano gerado: lembra de preencher depois da implementação', /depois da implementa/i.test(texto));
  ok('plano gerado: lista os critérios a cobrir', /CT feliz por critério/i.test(texto));

  // Esqueleto vazio NÃO deve parecer cobertura: o sensor reprova e diz o que falta.
  const cobertura = evaluatePathCoverage(plano, {
    requirePathCoverage: true,
    requiredSadPaths: ['permissao'],
    criteria: ['CA-1'],
  });
  ok('esqueleto vazio reprova a cobertura (não é plano executado)', cobertura.gaps.length > 0, JSON.stringify(cobertura.gaps.map((g) => g.subject)));
}

// ── 4. --sem-plano ──────────────────────────────────────────────────────────
rodar('FEAT-002', 'Sem', 'plano', '--sem-plano');
const dir2 = pasta('FEAT-002');
ok('--sem-plano cria só o requisito', dir2 !== null && !existsSync(path.join(dir2, 'plano-de-teste.md')));

// ── 5. --tristes restringe as categorias ────────────────────────────────────
rodar('FEAT-003', 'Tristes', 'escolhidos', '--tristes', 'permissao');
const dir3 = pasta('FEAT-003');
if (dir3) {
  const plano = parseTestPlan(readFileSync(path.join(dir3, 'plano-de-teste.md'), 'utf8'));
  const tristes = plano.cases.filter((c) => c.path === 'triste');
  ok('--tristes gera só as categorias pedidas', tristes.length === 1, String(tristes.length));
} else {
  falhas.push('--tristes não criou a spec');
}

rmSync(alvo, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-spec-plan: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-spec-plan: tudo ok');
