#!/usr/bin/env node
/**
 * check-knowledge-router.mjs — o mapa direcional não pode ser decorativo.
 *
 * Fundamento (Tan 2:58): a regra "consulte o grafo antes de ler" era prosa
 * (camada 3). Este check prova que ela virou código (camada 1):
 *   1. o builder gera fluxos/índice a partir de um grafo mínimo (0 crédito);
 *   2. o router devolve o bloco certo para o objetivo e VÁRIO para objetivo
 *      não relacionado (sem ruído);
 *   3. mutação negativa: sem índice, `knowledge check` reprova.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { KnowledgeBuilder } = await import(path.join(RAIZ, 'dist', 'context', 'KnowledgeBuilder.js'));
const { KnowledgeRouter } = await import(path.join(RAIZ, 'dist', 'context', 'KnowledgeRouter.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── grafo mínimo realista (vertical slice + views) ─────────────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-knowledge-'));
mkdirSync(path.join(ws, '.harness', 'knowledge'), { recursive: true });
const graphFile = path.join(ws, 'graph.json');

const nodes = [
  { id: 'a', label: 'create-area.controller.ts', source_file: 'src/domain/area/http/create-area.controller.ts' },
  { id: 'b', label: 'create-area.ts', source_file: 'src/domain/area/application/use-cases/area/create-area.ts' },
  { id: 'c', label: 'prisma-area.repository.ts', source_file: 'src/domain/area/infra/prisma-area.repository.ts' },
  { id: 'd', label: 'create-area.spec.ts', source_file: 'src/domain/area/application/use-cases/area/create-area.spec.ts' },
  { id: 'e', label: 'CapacitiesCard.vue', source_file: 'src/views/itineraries/updates/CapacitiesCard.vue' },
  { id: 'f', label: 'cardsStore.ts', source_file: 'src/views/itineraries/updates/cardsStore.ts' },
];
const links = [
  { source: 'b', target: 'c', relation: 'imports', source_file: 'src/domain/area/application/use-cases/area/create-area.ts' },
  { source: 'e', target: 'f', relation: 'imports', source_file: 'src/views/itineraries/updates/CapacitiesCard.vue' },
];
writeFileSync(graphFile, JSON.stringify({ nodes, links }), 'utf8');

// ── 1. builder gera fluxos e índice (0 crédito) ────────────────────────────
const builder = new KnowledgeBuilder();
const built = builder.build({
  cwd: ws,
  config: { dir: '.harness/knowledge', graphFile },
  emit: true,
});

ok('builder gerou fluxos', built.stats.flows >= 2, String(built.stats.flows));
ok('builder gerou index.json', built.files.some((f) => f.path === 'index.json'));
ok('builder citou fluxo domain:area', built.entries.some((e) => e.area === 'domain:area'));
ok('builder citou fluxo de views', built.entries.some((e) => e.area.startsWith('views:')));

const flowArea = built.files.find((f) => f.path.includes('domain-area'));
ok('fluxo tem arquivos-âncora', Boolean(flowArea && /create-area\.ts/.test(flowArea.content)));
ok('fluxo separa testes', Boolean(flowArea && /## Testes/.test(flowArea.content)));
ok('fluxo lista quem consome', Boolean(flowArea && /## Quem consome/.test(flowArea.content)));

// ── 2. router acerta o objetivo e cala no objetivo estranho ─────────────────
const router = new KnowledgeRouter(ws, { dir: '.harness/knowledge' });
ok('router disponível', router.available());

const blocoArea = router.blockFor('editar area tecnologica create-area');
ok('objetivo de área recebe o fluxo', /domain:area/.test(blocoArea), blocoArea.slice(0, 120));
const blocoCap = router.blockFor('capacidades no card de itineraries');
ok('objetivo de views recebe o fluxo', /views:itineraries/.test(blocoCap), blocoCap.slice(0, 120));
const blocoRuido = router.blockFor('migration de schema do banco');
ok('objetivo não relacionado não recebe ruído', blocoRuido === '', blocoRuido.slice(0, 80));
ok('bloco respeita o teto de tokens', blocoArea.length / 4 <= 900, String(Math.round(blocoArea.length / 4)));

// ── 3. mutação negativa: sem índice, o knowledge não existe ─────────────────
rmSync(path.join(ws, '.harness', 'knowledge', 'index.json'));
const routerSem = new KnowledgeRouter(ws, { dir: '.harness/knowledge' });
ok('sem índice: router não está disponível', routerSem.available() === false);
ok('sem índice: bloco é vazio (falha silenciosa, não quebra)', routerSem.blockFor('area') === '');

// ── 4. `ai ops knowledge check` reprova sem índice ──────────────────────────
import { execFileSync } from 'node:child_process';
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, knowledge: { dir: '.harness/knowledge' } }),
  'utf8',
);
let checkExit = 0;
try {
  execFileSync(
    process.execPath,
    [path.join(RAIZ, 'dist', 'index.js'), 'ops', 'knowledge', 'check'],
    { cwd: ws, stdio: 'pipe' },
  );
} catch (err) {
  checkExit = err.status ?? 1;
}
ok('knowledge check reprova sem índice (exit 1)', checkExit === 1, String(checkExit));

rmSync(ws, { recursive: true, force: true });

// ── 5. guia de estilo: filtra por seção relevante (corta o AGENTS.md inteiro) ──
const { filterRelevantSections } = await import(path.join(RAIZ, 'dist', 'context', 'LocalContextLoader.js'));
const guia = [
  '# Guia',
  '',
  'Regra geral do projeto.',
  '',
  '## 1. Estrutura do workspace',
  '',
  '| Pasta | O que é |',
  '| :--- | :--- |',
  '| `backend/` | API |',
  '| `frontend/` | SPA |',
  '',
  '## 2. Idioma e nomes',
  '',
  '- Código em inglês; comentário em pt-BR.',
  '',
  '## 3. Onde olhar antes de mexer',
  '',
  '| Preciso de | Vá para |',
  '| :--- | :--- |',
  '| specs | `specs/` |',
  '| laudos | `laudos/` |',
  '',
  '## 4. Capacidade do curso',
  '',
  'A capacidade do curso pertence à versão do curso.',
  '',
].join('\n');

const filtrado = filterRelevantSections(guia, 'editar capacidade do curso');
ok('filtro mantém a seção relevante', /Capacidade do curso/.test(filtrado));
ok('filtro mantém a seção de regra (idioma)', /Idioma e nomes/.test(filtrado));
ok('filtro corta a tabela de navegação', !/Estrutura do workspace/.test(filtrado), filtrado);
ok('filtro reduz o tamanho', filtrado.length < guia.length, `${filtrado.length}/${guia.length}`);
ok('objetivo vazio devolve o guia inteiro (seguro)', filterRelevantSections(guia, '') === guia);

if (falhas.length === 0) {
  console.log('\ncheck-knowledge-router: tudo ok');
  process.exit(0);
}
console.error('  FAIL knowledge router:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
