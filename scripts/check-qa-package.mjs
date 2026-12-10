#!/usr/bin/env node
/**
 * check-qa-package.mjs — o pacote de QA sai no molde do time, sem modelo.
 *
 * Fundamento (ADR 0001): o pacote da HU 59076 foi montado à mão — `documentos/`,
 * `prints/` numerados e um HTML único com as imagens embutidas. Este check prova
 * que o gerador reproduz a ESTRUTURA sem intervenção humana:
 *
 *   1. `documentos/`, `prints/` e o HTML existem;
 *   2. o HTML é arquivo único (imagens em base64) com as seções do molde;
 *   3. `prints/` tem um arquivo por captura, sem número duplicado;
 *   4. documento ausente vira lacuna declarada, não seção vazia silenciosa;
 *   5. nada aqui chama modelo (o módulo não importa `providers/`).
 *
 * Usa a auditoria real do workspace quando existe (`HARNESS_PACKAGE_FIXTURE`),
 * senão monta um alvo temporário com capturas sintéticas.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildQaPackage, printName } = await import(path.join(RAIZ, 'dist', 'audit', 'QaPackage.js'));
const { parseTestPlan } = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── partes puras ────────────────────────────────────────────────────────────
ok('printName numera e remove o prefixo antigo', printName(1, '01-lista-claro.png') === '01-lista-claro.png', printName(1, '01-lista-claro.png'));
ok('printName numera captura sem prefixo', printName(3, 'ct-012.png') === '03-ct-012.png', printName(3, 'ct-012.png'));
ok('printName preserva extensão', printName(1, 'a.JPG').endsWith('.jpg'), printName(1, 'a.JPG'));

// ── alvo real ou sintético ─────────────────────────────────────────────────
const FIXTURE = process.env.HARNESS_PACKAGE_FIXTURE ?? '/home/sn-387116/Documents/IN/.harness/audit/59076';
const usarReal = existsSync(path.join(FIXTURE, 'laudo.md')) && existsSync(path.join(FIXTURE, 'evidencias'));

const raiz = usarReal ? path.dirname(path.dirname(FIXTURE)) : mkdtempSync(path.join(tmpdir(), 'harness-pkg-'));
const auditDir = usarReal ? FIXTURE : path.join(raiz, '.harness', 'audit', '99998');
const evidDir = path.join(auditDir, 'evidencias');

if (!usarReal) {
  mkdirSync(evidDir, { recursive: true });
  writeFileSync(path.join(auditDir, 'laudo.md'), '# Laudo\n\n## Decisão\n\naprovado\n', 'utf8');
  writeFileSync(path.join(auditDir, 'resumo-card.md'), '## Auditoria 99998\n', 'utf8');
  // PNG mínimo válido (1×1) para o base64 ser imagem de verdade.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  writeFileSync(path.join(evidDir, '01-lista-claro.png'), png);
  writeFileSync(path.join(evidDir, '02-lista-escuro.png'), png);
}

const id = usarReal ? '59076' : '99998';
const planoFile = path.join(auditDir, 'plano-testes.md');
const plano = existsSync(planoFile) ? parseTestPlan(readFileSync(planoFile, 'utf8')) : null;

const out = path.join(raiz, 'pacote-teste');
const resultado = buildQaPackage({
  id,
  title: 'Pacote de teste',
  root: raiz,
  auditDir,
  layout: {
    dir: out,
    prints: path.join(out, 'prints'),
    documents: path.join(out, 'documentos'),
    html: path.join(out, `evidencias-${id}.html`),
    readme: path.join(out, 'LEIA-ME.md'),
  },
  evidenceDir: evidDir,
  plan: plano,
  planFile: existsSync(planoFile) ? planoFile : null,
  matrix: { totalCaptures: 0, inspected: 0, gaps: [], warnings: [], attributions: [] },
  embedImages: true,
  readme: true,
});

// ── 1. estrutura do molde ──────────────────────────────────────────────────
ok('pacote: pasta criada', existsSync(out));
ok('pacote: documentos/ existe', existsSync(path.join(out, 'documentos')));
ok('pacote: prints/ existe', existsSync(path.join(out, 'prints')));
ok('pacote: HTML existe', existsSync(resultado.html));
ok('pacote: LEIA-ME.md existe', resultado.readme !== null && existsSync(resultado.readme));

// ── 2. HTML: arquivo único com as seções do molde ──────────────────────────
const html = readFileSync(resultado.html, 'utf8');
const capturas = readdirSync(evidDir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).length;
const embutidas = (html.match(/data:image\/[a-z]+;base64,/g) ?? []).length;

ok('HTML: é HTML', /^<!doctype html>/i.test(html));
ok(`HTML: ${capturas} imagem(ns) embutida(s) em base64`, embutidas === capturas, `${embutidas}/${capturas}`);
ok('HTML: seção "Prints"', /<h2>Prints/.test(html));
ok('HTML: seção "Documentos que acompanham"', /Documentos que acompanham/.test(html));
ok('HTML: seção "Ressalvas"', /<h2>Ressalvas/.test(html));
ok('HTML: diz que não dá veredito', /não dá veredito|nao da veredito/i.test(html));
ok('HTML: sem placeholder de template', !html.includes('<ID>') && !html.includes('<título>'));
ok('HTML: tema claro/escuro no CSS', /prefers-color-scheme:dark/.test(html));

// ── 3. prints numerados sem duplicidade ───────────────────────────────────
const prints = readdirSync(path.join(out, 'prints'));
ok(`prints: um arquivo por captura (${prints.length})`, prints.length === capturas, String(prints.length));
const numeros = prints.map((p) => p.slice(0, 2));
ok('prints: numeração sem repetição', new Set(numeros).size === numeros.length, numeros.join(','));

// ── 4. documento ausente é lacuna declarada ────────────────────────────────
ok(
  'documentos: só o que existe é listado',
  resultado.documents.every((d) => existsSync(path.join(out, 'documentos', d))),
);
if (!existsSync(path.join(auditDir, 'impacto.md'))) {
  ok('documento ausente entra como lacuna', resultado.missing.some((m) => /impacto/.test(m)), JSON.stringify(resultado.missing));
}

// ── 5. custo zero: o módulo não fala com modelo ────────────────────────────
const fonte = readFileSync(path.join(RAIZ, 'src', 'audit', 'QaPackage.ts'), 'utf8');
ok('QaPackage não importa providers/MCP', !/from '\.\.\/providers|from '\.\.\/mcp/.test(fonte));

if (!usarReal) rmSync(raiz, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-qa-package: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-qa-package: tudo ok');
