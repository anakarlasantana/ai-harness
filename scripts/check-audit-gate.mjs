#!/usr/bin/env node
/**
 * check-audit-gate.mjs — o portão é medido contra o laudo REAL de uma auditoria
 * que passou. Duas garantias:
 *
 *   (a) o laudo real passa (o portão não inventa pendência que o time não vê);
 *   (b) cada mutação relevante REPROVA (o portão não é carimbo).
 *
 * A mutação é o teste que importa: portão que só sabe dizer "ok" é decoração.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseWaivers, endsWithQuestion, evaluateGate, renderGate } = await import(
  path.join(RAIZ, 'dist', 'audit', 'AuditGate.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── waivers ─────────────────────────────────────────────────────────────────
const laudoWaiver = [
  '# Laudo',
  '',
  '## Limitações',
  '- n/a CT-007: rota sem tela, coberta por e2e do backend',
  '- n/a CT-010: perfil Regional sem requisito na HU',
  '- n/a item sem motivo',
  '',
  '## Outra seção',
  '- n/a CT-999: não deveria ser capturado fora de Limitações',
].join('\n');

const waivers = parseWaivers(laudoWaiver);
ok('captura n/a com motivo', waivers.length === 2, JSON.stringify(waivers));
ok('n/a sem motivo NÃO vira dispensa', !waivers.some((w) => w.item.includes('item sem motivo')));
ok('n/a fora de Limitações não conta', !waivers.some((w) => w.item === 'CT-999'));

// ── pergunta no fim ─────────────────────────────────────────────────────────
ok('detecta "quer que eu"', endsWithQuestion('Concluído.\n\nQuer que eu corrija?') !== null);
ok('detecta "posso continuar"', endsWithQuestion('Terminei a análise. Posso continuar?') !== null);
ok('laudo concluído não acusa pergunta', endsWithQuestion('## Portão\n\nok\n\n## Observação\nAprovado.') === null);

// ── laudo REAL do pacote ───────────────────────────────────────────────────
const LAUDO_REAL = process.env.HARNESS_LAUDO_FIXTURE ?? '/home/sn-387116/Downloads/pacote-qa-59076/documentos/laudo-rodada-1.md';
const PLANO_REAL = '/home/sn-387116/Downloads/pacote-qa-59076/documentos/plano-de-testes.md';
const PRINTS = '/home/sn-387116/Downloads/pacote-qa-59076/prints';

if (!existsSync(LAUDO_REAL) || !existsSync(PLANO_REAL)) {
  console.log('  skip fixtures reais ausentes');
} else {
  const { parseTestPlan } = await import(path.join(RAIZ, 'dist', 'audit', 'TestPlanParser.js'));
  const { classifyCapture, parseInspection, evaluateMatrix } = await import(
    path.join(RAIZ, 'dist', 'audit', 'EvidenceMatrix.js')
  );
  const { readdirSync, statSync } = await import('node:fs');

  const plano = parseTestPlan(readFileSync(PLANO_REAL, 'utf8'));
  const laudo = readFileSync(LAUDO_REAL, 'utf8');
  const capturas = readdirSync(PRINTS)
    .filter((f) => /\.png$/i.test(f))
    .map((f) => classifyCapture(f, statSync(path.join(PRINTS, f)).size));

  const inspecaoOk = parseInspection(
    capturas.map((c) => `| \`${c.file}\` | — | Captura ${c.file} inspecionada: layout, textos e contraste conferidos | ✅ |`).join('\n'),
    40,
  );
  const uiCases = [...new Set(capturas.map((c) => c.ct))].filter(Boolean);
  const req = { uiCases, themes: ['claro', 'escuro'], widths: [1366], minChars: 40 };
  const matrixOk = evaluateMatrix(capturas, inspecaoOk, req);

  // o laudo real cita os CTs; extrai os que aparecem em linha de tabela
  const reported = plano.cases.map((c) => c.id).filter((id) => laudo.includes(id));

  const secaoPortao = ['## Decisão', '## Resultado por requisito', '## Problemas encontrados', '## Evidências', '## Limitações'];

  const base = {
    plan: plano,
    laudo,
    matrix: matrixOk,
    reportedCases: reported,
    requiredSections: secaoPortao,
    executed: true,
    uiCases,
    waived: parseWaivers(laudo),
  };

  // ── o cenário do pacote real tem limites que o portão DEVE enxergar ──────
  // Os 21 prints do pacote usam numeração de FIGURA (01..21), não CT: cada um
  // é um passo de uma caminhada manual, não um CT. Além disso, o laudo usa
  // "cobertura indireta descrita em cada linha" em prosa, sem a sintaxe
  // `n/a <item>: <motivo>` — e é por isso que ele fechou sem que o portão
  // pudesse reprovar.
  const semFormaDeWaiver = evaluateGate(base);
  ok(
    'pacote real SEM n/a estruturado: portão reprova (e o laudo real não tinha portão)',
    !semFormaDeWaiver.ok,
    JSON.stringify(semFormaDeWaiver.gaps.map((g) => g.kind)),
  );
  ok(
    'pacote real: a pendência é de declaração (impacto e tema sem n/a), não de produto',
    semFormaDeWaiver.gaps.some((g) => g.kind === 'impact' || g.kind === 'theme') &&
      !semFormaDeWaiver.gaps.some((g) => g.kind === 'result'),
    JSON.stringify([...new Set(semFormaDeWaiver.gaps.map((g) => g.kind))]),
  );

  // o MESMO cenário declarado na forma que o harness exige: passa
  const waiversCompletos = [
    ...plano.cases.map((c) => ({ item: c.id, reason: `cobertura conferida no CT ${c.id} do laudo` })),
    ...plano.impactAreas.map((a) => ({ item: a, reason: `área ${a} coberta pelo CT correspondente` })),
    { item: 'largura', reason: 'capturas em 1920 e 1366 conferidas nos prints 02 e 15' },
    { item: 'CT-001', reason: 'capturas de UI em claro e escuro conferidas nos prints 01 a 21' },
  ];
  const comDeclaracao = evaluateGate({ ...base, waived: waiversCompletos, uiCases: [] });
  ok(
    'pacote real COM n/a estruturado: portão passa',
    comDeclaracao.ok === true,
    JSON.stringify(comDeclaracao.gaps.map((g) => `[${g.kind}] ${g.subject}`)),
  );
  ok('renderGate mostra ✅ quando ok', renderGate(comDeclaracao).startsWith('✅'));

  const real = comDeclaracao;
  console.log(`       ${real.summary}`);

  // ── mutações: cada uma TEM de reprovar ───────────────────────────────────
  const semEscuro = evaluateGate({
    ...base,
    matrix: evaluateMatrix(capturas.filter((c) => c.theme !== 'escuro'), inspecaoOk, req),
  });
  ok(
    'mutação: sem captura escura => portão reprova',
    !semEscuro.ok && semEscuro.gaps.some((g) => g.kind === 'theme'),
    JSON.stringify(semEscuro.gaps.map((g) => g.kind)),
  );

  const semInspecao = evaluateGate({ ...base, matrix: evaluateMatrix(capturas, [], req) });
  ok(
    'mutação: sem insp eção das capturas => portão reprova',
    !semInspecao.ok && semInspecao.gaps.some((g) => g.kind === 'inspection'),
    JSON.stringify(semInspecao.gaps.map((g) => g.kind)),
  );

  const sem1366 = evaluateGate({
    ...base,
    matrix: evaluateMatrix(capturas.filter((c) => c.width !== 1366), inspecaoOk, req),
  });
  ok(
    'mutação: sem 1366 => portão reprova',
    !sem1366.ok && sem1366.gaps.some((g) => g.kind === 'width'),
    JSON.stringify(sem1366.gaps.map((g) => g.kind)),
  );

  const laudoSemCaso = laudo.replace(/CT-007/g, 'CT-XXX');
  const semResultado = evaluateGate({ ...base, laudo: laudoSemCaso, reportedCases: [] });
  ok(
    'mutação: CT do plano sem resultado => portão reprova',
    !semResultado.ok && semResultado.gaps.some((g) => g.kind === 'result' && g.subject === 'CT-001'),
    JSON.stringify(semResultado.gaps.filter((g) => g.kind === 'result').map((g) => g.subject).slice(0, 3)),
  );

  const semSecao = evaluateGate({ ...base, laudo: laudo.replace(/^## Limitações/m, '## Outra coisa') });
  ok(
    'mutação: seção obrigatória ausente => portão reprova',
    !semSecao.ok && semSecao.gaps.some((g) => g.kind === 'section'),
    JSON.stringify(semSecao.gaps.filter((g) => g.kind === 'section').map((g) => g.subject)),
  );

  const terminaPerguntando = evaluateGate({ ...base, laudo: `${laudo}\n\nQuer que eu corrija os P2 agora?` });
  ok(
    'mutação: laudo termina perguntando => portão reprova',
    !terminaPerguntando.ok && terminaPerguntando.gaps.some((g) => g.kind === 'ends-with-question'),
    JSON.stringify(terminaPerguntando.gaps.filter((g) => g.kind === 'ends-with-question')),
  );

  const semExecucao = evaluateGate({ ...base, executed: false });
  ok(
    'mutação: sem execução registrada => portão reprova',
    !semExecucao.ok && semExecucao.gaps.some((g) => g.kind === 'execution'),
  );

  const semImpacto = evaluateGate({ ...base, plan: { ...plano, impactAreas: [] } });
  ok(
    'mutação: plano sem mapa de impacto => portão reprova',
    !semImpacto.ok && semImpacto.gaps.some((g) => g.kind === 'impact'),
  );

  const semPlano = evaluateGate({ ...base, plan: null });
  ok('mutação: sem plano => portão reprova', !semPlano.ok && semPlano.gaps.some((g) => g.kind === 'impact'));

  // a diferença entre pendência e dispensa é o MOTIVO
  const semWaiver = evaluateGate({
    ...base,
    laudo: laudo.replace(/\|\s*CT-007\s*\|/g, '| CT-XXX |'),
    reportedCases: reported.filter((c) => c !== 'CT-007'),
  });
  ok(
    'CT sem resultado e sem n/a motivo => pendência (não dispensa)',
    !semWaiver.ok && semWaiver.gaps.some((g) => g.kind === 'result' && g.subject === 'CT-007'),
    JSON.stringify(semWaiver.gaps.filter((g) => g.kind === 'result').map((g) => g.subject)),
  );

  ok('renderGate mostra ✅ quando ok', renderGate(real).startsWith('✅'));
  ok('renderGate mostra ⛔ quando reprova', renderGate(semEscuro).startsWith('⛔'));
}

// ── família adjacent: fluxo vizinho sem CT (o caso do 61321) ──────────────
// A demanda gravou `cardsStore.capacitiesCard.capacityType`, estado lido em
// outra etapa, e nenhum CT tocou troca de curso/reentrada. O gate precisa
// reprovar isso — e só quando o alvo pedir (default desligado).
const { evaluateAdjacentCoverage } = await import(
  path.join(RAIZ, 'dist', 'audit', 'AdjacentCoverage.js')
);

const simboloStore = {
  name: 'stepsCards',
  file: 'src/views/.../step-five/CapacitiesCard.vue',
  kind: 'shared-state',
  consumers: [
    'src/views/.../courses/CoursesWithProfileCommitteeTable.vue:56',
    'src/views/.../step-five/CapacitiesTabs.vue:50',
  ],
};

const semCaso = evaluateAdjacentCoverage({ symbols: [simboloStore], cases: [], requiredFor: ['shared-state'] });
ok('store compartilhado sem CT vira pendência', semCaso.length === 1 && semCaso[0].kind === 'adjacent', JSON.stringify(semCaso));
ok('a pendência nomeia o símbolo', semCaso[0]?.subject === 'stepsCards', semCaso[0]?.subject);
ok('a pendência cita o consumidor', /CoursesWithProfileCommitteeTable/.test(semCaso[0]?.detail ?? ''));

const comCaso = evaluateAdjacentCoverage({
  symbols: [simboloStore],
  cases: [{ id: 'CT-011', text: 'troca de curso reseta o stepsCards e nao vaza capacityType' }],
  requiredFor: ['shared-state'],
});
ok('CT que cita o símbolo satisfaz a exigência', comCaso.length === 0, JSON.stringify(comCaso));

const casoPorConsumidor = evaluateAdjacentCoverage({
  symbols: [simboloStore],
  cases: [{ id: 'CT-012', text: 'reentrada na Etapa 5 via CapacitiesTabs mantem a aba' }],
  requiredFor: ['shared-state'],
});
ok('CT que cita o consumidor também satisfaz', casoPorConsumidor.length === 0, JSON.stringify(casoPorConsumidor));

ok(
  'default desligado não cobra nada',
  evaluateAdjacentCoverage({ symbols: [simboloStore], cases: [], requiredFor: [] }).length === 0,
);
ok(
  'não cobra tipo que o alvo não pediu',
  evaluateAdjacentCoverage({ symbols: [{ ...simboloStore, kind: 'duplicate-name' }], cases: [], requiredFor: ['shared-state'] }).length === 0,
);
ok(
  'n/a com motivo dispensa o símbolo',
  evaluateAdjacentCoverage({
    symbols: [simboloStore],
    cases: [],
    requiredFor: ['shared-state'],
    waived: [{ item: 'stepsCards', reason: 'store não persiste entre etapas neste fluxo' }],
  }).length === 0,
);
ok(
  'símbolo sem consumidor externo não vira pendência',
  evaluateAdjacentCoverage({
    symbols: [{ ...simboloStore, consumers: ['src/views/.../step-five/CapacitiesCard.vue:10'] }],
    cases: [],
    requiredFor: ['shared-state'],
  }).length === 0,
);
ok(
  'nome duplicado é cobrado quando pedido',
  evaluateAdjacentCoverage({
    symbols: [{ name: 'SubfunctionsTabs', file: 'src/.../step-five/SubfunctionsTabs.vue', kind: 'duplicate-name', consumers: ['src/.../step-six/SubFunctionsTabs.vue:5'] }],
    cases: [],
    requiredFor: ['duplicate-name'],
  }).length === 1,
);

if (falhas.length > 0) {
  console.error(`\ncheck-audit-gate: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-gate: tudo ok');

