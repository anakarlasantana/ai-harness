#!/usr/bin/env node
/**
 * check-genericity.mjs — a fábrica não pode conhecer produto.
 *
 * Regra 2 do AGENTS.md: "o harness executa o que o alvo declara; não embute
 * nome de produto no código". Quando escrevi este check, ele encontrou dois
 * vazamentos reais e antigos: `DemandBriefing` com comandos por repo de um
 * workspace e `lessons-commands` com `if (repo === '<produto>')`.
 *
 * Foi exatamente o caso da Tan: a correção virou CHECK, não uma linha nova no
 * AGENTS.md — porque regra em prosa depende de alguém lembrar.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

/**
 * Nomes de produto/container que NUNCA pertencem ao `src/`.
 *
 * Mantido como dado (não como regexp no código) para o check ser auditável: se
 * um nome novo aparecer num workspace, entra aqui — e o check passa a protegê-lo.
 */
const PROIBIDOS = [
  'sin.',
  'sin.backend',
  'sin.frontend',
  'sin.sql',
  'sin_teste',
  'sin2',
  'docker.localhost',
  '/spy',
  'devops_postgresql',
  'Traefik',
  'Vuetify',
  'Vuexy',
];

/** Todos os .ts de `src/`, recursivo. */
function listarSrc(dir = path.join(RAIZ, 'src')) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const abs = path.join(dir, e);
    if (statSync(abs).isDirectory()) out.push(...listarSrc(abs));
    else if (e.endsWith('.ts')) out.push(abs);
  }
  return out;
}

/**
 * Só conta ocorrência em CÓDIGO — comentário que cita o nome do produto como
 * exemplo histórico é documentação legítima (e foi como registrei a correção).
 */
function emCodigo(linha) {
  const semComentarioDeLinha = linha.replace(/\/\/.*$/, '');
  const semComentarioDeBloco = semComentarioDeLinha.replace(/\/\*.*?\*\//g, '');
  return semComentarioDeBloco.replace(/^\s*\*.*$/, '');
}

const arquivos = listarSrc();
ok(`src/ tem ${arquivos.length} arquivo(s) TypeScript`, arquivos.length > 0);

const vazamentos = [];
for (const arquivo of arquivos) {
  const rel = path.relative(RAIZ, arquivo);
  const linhas = readFileSync(arquivo, 'utf8').split('\n');
  linhas.forEach((linha, i) => {
    const codigo = emCodigo(linha);
    if (codigo.trim().length === 0) return;
    for (const p of PROIBIDOS) {
      // Também a forma escapada em regex (`sin\\.`): foi assim que dois vazamentos passaram.
      const escapado = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (codigo.includes(p) || (escapado !== p && codigo.includes(escapado))) vazamentos.push(`${rel}:${i + 1} — "${p}"`);
    }
  });
}

ok(
  'nenhum nome de produto em código de src/',
  vazamentos.length === 0,
  vazamentos.length > 0 ? `\n      ${vazamentos.slice(0, 8).join('\n      ')}` : '',
);

// Guarda-corpo do próprio check: ele PRECISA detectar. Se `emCodigo` deixar
// tudo passar por engano, o check vira carimbo.
ok('o check detecta vazamento quando existe', emCodigo("const x = 'sin.backend'").includes('sin.backend'));
ok('o check ignora comentário de linha', !emCodigo('// era sin.backend antes').includes('sin.backend'));
ok('o check ignora bloco de comentário', !emCodigo(' * sin.frontend como exemplo').includes('sin.frontend'));
ok('o check não esconde string em código', emCodigo('if (repo === "sin.frontend")').includes('sin.frontend'));

if (falhas.length > 0) {
  console.error(`\ncheck-genericity: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-genericity: tudo ok');
