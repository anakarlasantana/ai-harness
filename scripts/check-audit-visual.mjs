#!/usr/bin/env node
/**
 * check-audit-visual.mjs — a matriz visual é medida contra os prints de uma
 * auditoria real (21 arquivos), não contra nomes inventados.
 *
 * Prova o que o harness DEVE garantir e o que ele NÃO pode fazer:
 *   garante: claro+escuro por CT de UI, largura menor, inspeção declarada;
 *   não faz: aprovar imagem que ninguém olhou.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  classifyCapture,
  parseInspection,
  evaluateMatrix,
  summarizeMatrix,
  renderMatrix,
} = await import(path.join(RAIZ, 'dist', 'audit', 'EvidenceMatrix.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const PRINTS = process.env.HARNESS_PRINTS_DIR ?? '/home/sn-387116/Downloads/pacote-qa-59076/prints';

// ── classificação de nome ───────────────────────────────────────────────────
ok('nome com prefixo ct-001', classifyCapture('ct-001-lista-claro.png').ct === 'CT-001');
ok('nome numérico 01-...', classifyCapture('01-lista-claro.png').ct === 'CT-001');
ok('tema claro', classifyCapture('01-lista-claro.png').theme === 'claro');
ok('tema escuro', classifyCapture('02-lista-escuro-1366.png').theme === 'escuro');
ok('largura 1366', classifyCapture('02-lista-escuro-1366.png').width === 1366);
ok('sem largura quando não há', classifyCapture('01-lista-claro.png').width === null);
ok('nome fora da convenção não inventa CT', classifyCapture('screenshot-final.png').ct === null);

// ── inspeção ────────────────────────────────────────────────────────────────
const inspTabela = parseInspection(
  '| Captura | CT | O que se vê | Conforme? |\n| --- | --- | --- | --- |\n' +
    '| `01-lista-claro.png` | CT-012 | Lista com 7 colunas, total de 42093 e paginação visível no rodapé | ✅ |\n',
  20,
);
ok('lê inspeção em tabela', inspTabela.length === 1 && inspTabela[0]?.file === '01-lista-claro.png');
ok('não confunde cabeçalho com entrada', !inspTabela.some((e) => /captura/i.test(e.file)));
ok(
  'descrição da tabela é capturada',
  (inspTabela[0]?.description.length ?? 0) > 20,
  inspTabela[0]?.description,
);

const inspLista = parseInspection(
  '- 02-lista-escuro-1366.png: lista no tema escuro em 1366, sem corte e com contraste ok\n' +
    '- 03-ordenacao.png: descricao curta\n',
  20,
);
ok('lê inspeção em lista', inspLista.length === 2);
ok('guarda descrição curta para o relatório reprovar', inspLista[1]?.description.length === 15);

const atribuida = parseInspection(
  '- 01-lista-claro.png: lista com colunas e total | insp: Ana Karla\n',
  10,
);
ok('extrai quem inspecionou', atribuida[0]?.author === 'Ana Karla', JSON.stringify(atribuida[0]));

// ── matriz contra os prints reais ───────────────────────────────────────────
if (!existsSync(PRINTS)) {
  console.log(`  skip prints reais ausentes (${PRINTS})`);
} else {
  const capturas = readdirSync(PRINTS)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    .map((f) => classifyCapture(f, statSync(path.join(PRINTS, f)).size));

  ok('prints reais: 21 capturas encontradas', capturas.length === 21, String(capturas.length));
  ok('prints reais: todas com CT', capturas.every((c) => c.ct !== null));
  ok(
    'prints reais: existe captura em 1366',
    capturas.some((c) => c.width === 1366),
    JSON.stringify(capturas.filter((c) => c.width === 1366).map((c) => c.file)),
  );

  // inspeção completa das 21 (o que o portão vai exigir)
  const inspecaoCompleta = capturas
    .map((c) => `| \`${c.file}\` | — | Captura ${c.file} descrita com detalhe suficiente para o portão aceitar | ✅ |`)
    .join('\n');
  const entradas = parseInspection(inspecaoCompleta, 40);

  // CTs de UI: os 12 casos de UI do plano real usam captura
  const uiCases = [...new Set(capturas.map((c) => c.ct))].filter(Boolean);
  const req = { uiCases, themes: ['claro', 'escuro'], widths: [1366], minChars: 40 };

  const completo = evaluateMatrix(capturas, entradas, req);
  ok(
    'matriz com tudo inspecionado não gera lacuna de inspeção',
    !completo.gaps.some((g) => g.kind === 'not-inspected' || g.kind === 'short-description'),
    JSON.stringify(completo.gaps.slice(0, 3)),
  );
  ok('matriz completa não acusa arquivo vazio', !completo.gaps.some((g) => g.kind === 'empty-file'));
  ok(
    'matriz marca tema faltando quando o CT só tem claro',
    (() => {
      const soClaro = capturas.filter((c) => c.theme !== 'escuro');
      const r = evaluateMatrix(soClaro, entradas, req);
      return r.gaps.some((g) => g.kind === 'theme-missing');
    })(),
  );

  // ── mutação negativa: o que o portão TEM de reprovar ─────────────────────
  const semInspecao = evaluateMatrix(capturas, [], req);
  ok(
    'mutação: sem inspecao.md => toda captura vira lacuna',
    semInspecao.gaps.filter((g) => g.kind === 'not-inspected').length === capturas.length,
    String(semInspecao.gaps.filter((g) => g.kind === 'not-inspected').length),
  );

  const semEscuro = evaluateMatrix(
    capturas.filter((c) => c.theme !== 'escuro'),
    entradas,
    req,
  );
  ok(
    'mutação: sem captura escura => lacuna de tema',
    semEscuro.gaps.some((g) => g.kind === 'theme-missing'),
    JSON.stringify(semEscuro.gaps.filter((g) => g.kind === 'theme-missing').slice(0, 2)),
  );

  const sem1366 = evaluateMatrix(
    capturas.filter((c) => c.width !== 1366),
    entradas,
    req,
  );
  ok(
    'mutação: sem 1366 => lacuna de largura',
    sem1366.gaps.some((g) => g.kind === 'width-missing'),
    JSON.stringify(sem1366.gaps.filter((g) => g.kind === 'width-missing')),
  );

  const descricaoCurta = parseInspection(
    capturas.map((c) => `| \`${c.file}\` | — | ok | ✅ |`).join('\n'),
    40,
  );
  const curta = evaluateMatrix(capturas, descricaoCurta, req);
  ok(
    'mutação: descrição curta => lacuna',
    curta.gaps.filter((g) => g.kind === 'short-description').length === capturas.length,
  );

  const vazio = evaluateMatrix([], [], req);
  ok('matriz vazia é dita, não aprovada', vazio.totalCaptures === 0 && vazio.gaps.length > 0);
  ok('resumo de matriz vazia não diz "ok"', !/matriz ok/.test(summarizeMatrix(vazio)));

  console.log(`       ${summarizeMatrix(completo)}`);
  ok('render produz tabela de inspeção', renderMatrix(completo).includes('**Matriz de evidência:**'));
  ok(
    'inspeção sem atribuição é declarada como tal',
    /não atribuída/.test(summarizeMatrix(completo)),
    summarizeMatrix(completo),
  );
}

if (falhas.length > 0) {
  console.error(`\ncheck-audit-visual: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-visual: tudo ok');
