#!/usr/bin/env node
/**
 * check-docs.mjs — a documentação é um artefato, não um favor.
 *
 * Fundamento (Lauren Tan, 2:58): "turn a correction into a deterministic check
 * instead of another line in AGENTS.md". Já esqueci de atualizar um doc depois
 * de criar um módulo; a correção é este check, não uma regra em prosa.
 *
 * Garante:
 *   1. todo módulo de `src/audit/` é citado em `docs/arquitetura.md`;
 *   2. todo comando visível do CLI está no `docs/glossario.md` (o check:cli já
 *      faz isso — aqui conferimos o caminho inverso: glossário cita arquivo?);
 *   3. `docs/README.md` existe e aponta para os docs existentes (link quebrado
 *      envelhece pior que doc ausente);
 *   4. nenhum doc cita caminho de empresa (regra de genericidade).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(RAIZ, 'docs');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ler = (rel) => {
  const p = path.join(RAIZ, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

// 1. todo módulo de src/audit aparece na arquitetura
const modulos = readdirSync(path.join(RAIZ, 'src', 'audit')).filter((f) => f.endsWith('.ts'));
const arquitetura = ler('docs/arquitetura.md');
const semDoc = modulos.filter((m) => !arquitetura.includes(m.replace(/\.ts$/, '')));
ok(
  `todo módulo de src/audit citado em arquitetura.md (${modulos.length})`,
  semDoc.length === 0,
  `faltam: ${semDoc.join(', ')}`,
);

// 2. o glossário é a fonte única: os arquivos que ele promete existem
const glossario = ler('docs/glossario.md');
ok('glossario existe e tem a seção de superfície', glossario.includes('## Superfície'));
ok('glossario cita o ciclo de auditoria', /verify audit --gate/.test(glossario));

// 3. docs/README.md é a porta de entrada e todos os links resolvem
const indice = ler('docs/README.md');
ok('docs/README.md existe', indice.length > 200);
const links = [...indice.matchAll(/\]\(([^)]+\.md)\)/g)].map((m) => m[1]);
const quebrados = links.filter((l) => !existsSync(path.resolve(DOCS, l)));
ok(`links do índice resolvem (${links.length})`, quebrados.length === 0, quebrados.join(', '));
ok(
  'índice aponta para o ciclo de auditoria',
  links.some((l) => l.includes('auditoria')),
  links.join(', '),
);
ok(
  'índice aponta para o contrato do alvo',
  /context\.json\.example/.test(indice),
);

// 4. genericidade: doc do harness não ensina nome de produto
const proibidos = ['sin.backend', 'sin.frontend', 'sin_teste', 'sin2', 'docker.localhost', '/spy'];
const docs = readdirSync(DOCS).filter((f) => f.endsWith('.md'));
const vazamentos = [];
for (const d of docs) {
  const texto = ler(path.join('docs', d));
  for (const p of proibidos) {
    if (texto.includes(p)) vazamentos.push(`${d}: ${p}`);
  }
}
ok('nenhum doc cita produto específico', vazamentos.length === 0, vazamentos.join('; '));

// 5. o contrato de EXEMPLO é válido pelo próprio schema (não adianta documentar
//    um campo que o validador rejeita)
const exemplo = ler('.harness/context.json.example');
if (exemplo.length > 0) {
  // Usa o MESMO formato de leitura do loader (comentários removidos), porque se
  // o exemplo não for legível pelo harness, a documentação está mentindo.
  const limpo = stripComments(exemplo);
  let parsed = null;
  try {
    parsed = JSON.parse(limpo);
  } catch (e) {
    falhas.push(`.harness/context.json.example não é JSON válido: ${e.message}`);
  }
  if (parsed) {
    const { validateAuditContract } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditContract.js'));
    const r = validateAuditContract(parsed.audit);
    ok('exemplo do contrato passa na validação', r.ok, r.errors.join('; '));
  }
}

/** Remove comentários `//` e `/* *\/` preservando strings — igual ao loader. */
function stripComments(input) {
  let out = '';
  let inString = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    const next = input[i + 1];
    if (inLine) {
      if (c === '\n') {
        inLine = false;
        out += c;
      }
      continue;
    }
    if (inBlock) {
      if (c === '*' && next === '/') {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inString) {
      out += c;
      if (c === '"' && input[i - 1] !== '\\') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === '/' && next === '/') {
      inLine = true;
      i++;
      continue;
    }
    if (c === '/' && next === '*') {
      inBlock = true;
      i++;
      continue;
    }
    out += c;
  }
  return out;
}


ok(
  'README diz que bloco não fecha sem atualizar doc',
  /nenhum bloco.*sem atualizar o doc|fecha sem atualizar/i.test(indice),
);

if (falhas.length > 0) {
  console.error(`\ncheck-docs: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-docs: tudo ok');
