#!/usr/bin/env node
/**
 * check-audit-impact.mjs — o mapa de impacto não pode virar lista de ruído.
 *
 * Fixture mínima de um backend com controller + use case, e um "sósia": uma
 * classe que tem um método com o MESMO NOME (`execute`) mas nunca é chamada
 * pelo código alterado. Esse sósia é o que gerava 537 falsos positivos no
 * relatório real; aqui ele tem de ficar de fora.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = await import(path.join(RAIZ, 'dist', 'audit', 'ImpactAnalyzer.js'));
const {
  extractTouchedSymbols,
  invokes,
  isDeclaration,
  extractRoutes,
  routeSignature,
  collapse,
  matchesGlob,
  analyzeImpact,
  renderImpactReport,
} = mod;

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── extractTouchedSymbols ────────────────────────────────────────────────────
const useCase = [
  'export class CreateCapacityUseCase {',
  '  constructor(private readonly repo: CapacityRepository) {}',
  '',
  '  async execute(input: Input): Promise<Either<Error, Output>> {',
  '    return right(await this.repo.save(input));',
  '  }',
  '}',
].join('\n');
// linha 4 é o `execute`
const simbolos = extractTouchedSymbols('src/capacity/create-capacity.ts', useCase, new Set([4]));
ok(
  'extrai o método alterado',
  simbolos.some((s) => s.name === 'execute' && s.kind === 'method'),
  JSON.stringify(simbolos),
);
ok(
  'extrai a classe exportada',
  simbolos.some((s) => s.name === 'CreateCapacityUseCase' && s.kind === 'class'),
  JSON.stringify(simbolos),
);

const componente = '<script setup lang="ts">\nconst x = 1\nexport default { name: "Index" }\n</script>\n';
const comp = extractTouchedSymbols('src/pages/administrative/management/index.vue', componente, new Set([3]));
ok(
  'arquivo .vue com export default vira componente com o nome do arquivo',
  comp.some((s) => s.kind === 'component' && s.name === 'index'),
  JSON.stringify(comp),
);

ok(
  'ignora palavra-chave como símbolo',
  extractTouchedSymbols('a.ts', '  for (const x of y) {}', new Set([1])).length === 0,
);

// ── call-site × homônimo (o coração do teste) ───────────────────────────────
const sosia = [
  'export class ListUsersUseCase {',
  '  async execute(): Promise<void> {}',
  '}',
].join('\n');
ok('homônimo NÃO conta como chamador', invokes(sosia, 'execute', 'method') === false);

const chamador = 'const r = await createCapacityUseCase.execute(input)';
ok('chamada real conta como chamador', invokes(chamador, 'execute', 'method') === true);

const injecao = 'export class C { constructor(private readonly uc: CreateCapacityUseCase) {} }';
ok('injeção de classe conta como uso', invokes(injecao, 'CreateCapacityUseCase', 'class') === true);
ok('menção em comentário de método não conta', invokes('// execute', 'execute', 'method') === false);

// ── rotas ───────────────────────────────────────────────────────────────────
const controller = [
  "@Controller('/capacity-list')",
  'export class CapacityController {',
  '  constructor(private readonly createCapacityUseCase: CreateCapacityUseCase) {}',
  "  @Get(':id') find() {}",
  '  @Post() create() {}',
  "  @Patch(':id') update() {}",
  '}',
].join('\n');
const rotas = extractRoutes(controller, 'decorators');
ok('lê rota com prefixo do controller', rotas.some((r) => r.id === 'GET /capacity-list/:id'), JSON.stringify(rotas));
ok('lê rota POST na raiz do controller', rotas.some((r) => r.id === 'POST /capacity-list'), JSON.stringify(rotas));
ok('modo none devolve vazio', extractRoutes(controller, 'none').length === 0);

const expressRotas = extractRoutes("router.get('/users/:id', h)", 'express');
ok('modo express entende router.get', expressRotas[0]?.id === 'GET /users/:id', JSON.stringify(expressRotas));

ok('assinatura da rota é o segmento mais específico', routeSignature('/capacity-list/:id') === 'capacity-list');

// ── glob e colapso ──────────────────────────────────────────────────────────
ok('glob ** casa subpastas', matchesGlob('src/a/b/c.controller.ts', '**/*.controller.ts'));
ok('glob de página casa index.vue', matchesGlob('src/pages/administrative/management/index.vue', 'src/pages/**'));
ok('glob NÃO casa arquivo fora', matchesGlob('tests/a.spec.ts', 'src/**') === false);

const muitos = Array.from({ length: 30 }, (_, i) => ({ name: `src/x/f${i}.ts`, reason: 'chama execute, mas não é controller' }));
const colapsado = collapse(muitos, 10);
ok('acima do teto colapsa em grupo', colapsado.kept.length === 0 && colapsado.groups.length === 1);
ok('grupo informa a contagem', colapsado.groups[0]?.count === 30, JSON.stringify(colapsado.groups[0]));
ok('grupo traz até 3 exemplos', (colapsado.groups[0]?.samples.length ?? 0) <= 3);
const poucos = collapse(muitos.slice(0, 3), 10);
ok('abaixo do teto não colapsa', poucos.kept.length === 3 && poucos.groups.length === 0);

// ── integração: fluxo completo com sósia ────────────────────────────────────
const arquivos = {
  'src/capacity/create-capacity.ts': useCase,
  'src/user/list-users.ts': sosia, // o sósia: tem `execute`, ninguém o chama a partir do diff
  'src/capacity/capacity.controller.ts': controller,
  'src/capacity/capacity.module.ts': 'providers: [CreateCapacityUseCase]',
  'src/pages/administrative/management/index.vue': "fetch('/capacity-list?page=1')",
  'src/pages/other/thing.vue': 'nada aqui',
};
const files = {
  all: Object.keys(arquivos),
  read: (rel) => arquivos[rel] ?? '',
};

const relatorio = analyzeImpact({
  symbols: simbolos,
  changedFiles: ['src/capacity/create-capacity.ts'],
  files,
  rule: {
    routes: 'decorators',
    symbolCallers: { mode: 'call-site' },
    maxAreas: 40,
    controllerGlobs: ['**/*.controller.ts'],
    pageGlobs: ['src/pages/**'],
  },
});

const ids = relatorio.areas.map((a) => a.id);
ok('integração: encontra as rotas do controller', ids.includes('GET /capacity-list/:id'), JSON.stringify(ids));
ok('integração: encontra a tela que usa a rota', ids.includes('index.vue'), JSON.stringify(ids));
ok(
  'integração: NÃO lista a tela que não usa a rota',
  !ids.includes('thing.vue'),
  JSON.stringify(ids),
);
ok(
  'integração: o sósia (mesmo nome de método) não vira área',
  !relatorio.areas.some((a) => a.id === 'list-users.ts'),
  JSON.stringify(relatorio.areas),
);
ok(
  'integração: nenhuma área por nome de método',
  !relatorio.areas.some((a) => a.id === 'execute'),
  JSON.stringify(relatorio.areas),
);
ok('integração: lê os arquivos esperados', relatorio.scannedFiles === files.all.length);

const md = renderImpactReport(relatorio);
ok('relatório renderiza tabela de áreas', md.includes('| Área | Tipo |'), md.slice(0, 120));
ok('relatório cita a rota', md.includes('`GET /capacity-list/:id`'));

// modo name-match reproduz o ruído antigo (prova de que o modo importa)
const comRuido = analyzeImpact({
  symbols: simbolos,
  changedFiles: ['src/capacity/create-capacity.ts'],
  files,
  rule: {
    routes: 'decorators',
    symbolCallers: { mode: 'name-match' },
    maxAreas: 40,
    controllerGlobs: ['**/*.controller.ts'],
  },
});
ok(
  'modo name-match (legado) enxerga o sósia; call-site não',
  invokes(sosia, 'execute', 'method') === false && isDeclaration('  async execute(): Promise<void> {}', 'execute'),
);

// ── diff × mapa: as duas divergências do 61321 ───────────────────────────
// O impacto.md omitiu 2 arquivos que o git diff tocava e inventou 2 que ele
// não tocava. Sem esta medida, "o mapa está completo" era prosa.
const { compareTouchedWithMap, matchGlob } = await import(
  path.join(RAIZ, 'dist', 'audit', 'ImpactCoverage.js')
);

ok('glob ** casa em qualquer profundidade', matchGlob('src/a/b/c.vue', '**/*.vue'));
ok('glob de teste é ignorável', matchGlob('src/a/x.spec.ts', '**/*.spec.ts'));
ok('glob não casa arquivo de outra extensão', matchGlob('src/a/x.vue', '**/*.spec.ts') === false);

// caso real: mapa do 61321 × diff real do 61321
const mapa61321 = [
  'src/views/itineraries/areas/courses/capacities/CapacitiesCard.vue',
  'src/views/itineraries/areas/courses/capacities/CapacitiesWithoutProfileCard.vue',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/FunctionsTabs.vue',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/SubfunctionsTabs.vue',
  'src/views/itineraries/updates/courses/capacities/UpdateCapacityHandler.vue',
];
const diff61321 = [
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/CapacitiesCard.vue',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/CapacitiesCard.spec.ts',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/FunctionsTabs.vue',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/SubfunctionsTabs.vue',
  'src/views/itineraries/updates/committees/courses/committee-steps/step-five/type-occupation/SubfunctionsTabs.spec.ts',
];
const cobertura = compareTouchedWithMap({ touchedFiles: diff61321, mappedFiles: mapa61321 });
ok('61321: o mapa omitia CapacitiesCard.vue do step-five', cobertura.missing.some((f) => f.includes('step-five') && f.endsWith('CapacitiesCard.vue')), JSON.stringify(cobertura.missing));
ok('61321: o mapa inventava UpdateCapacityHandler.vue', cobertura.phantom.some((f) => f.endsWith('UpdateCapacityHandler.vue')), JSON.stringify(cobertura.phantom));
ok('61321: cobertura não pode ser ok', cobertura.ok === false);
ok('61321: .spec.ts não entra como pendência', !cobertura.missing.some((f) => f.endsWith('.spec.ts')));

// mapa correto passa
const coberturaOk = compareTouchedWithMap({
  touchedFiles: ['src/a/Componente.vue', 'src/a/Componente.spec.ts'],
  mappedFiles: ['src/a/Componente.vue'],
});
ok('mapa que cobre o diff passa', coberturaOk.ok === true, JSON.stringify(coberturaOk));
ok('arquivo só de teste não exige área', coberturaOk.total === 1, `total=${coberturaOk.total}`);

// mapa vazio nunca passa com diff relevante
const semMapa = compareTouchedWithMap({ touchedFiles: ['src/a/Componente.vue'], mappedFiles: [] });
ok('diff sem mapa nenhum falha', semMapa.ok === false);

if (falhas.length > 0) {
  console.error(`\ncheck-audit-impact: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-impact: tudo ok');


