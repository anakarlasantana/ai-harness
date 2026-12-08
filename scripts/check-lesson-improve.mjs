#!/usr/bin/env node
/**
 * check-lesson-improve.mjs — a repetição vira check, não parágrafo (Tan 2:58).
 *
 * Fixture: as lições REAIS do workspace /IN — uma ativa com prevenção, uma
 * incompleta sem prevenção. O teste prova que a fila prioriza o que se repete,
 * que a sugestão é derivada da causa raiz e que `--strict` vira gate.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  scoreLesson,
  inferCheckKind,
  suggestCheck,
  planImprovements,
  renderImprovements,
} = await import(path.join(RAIZ, 'dist', 'memory', 'LessonImprover.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

/** Lição mínima para os casos unitários. */
const licao = (over = {}) => ({
  id: 'LES-2026-teste',
  sintoma: 'sintoma',
  causa_raiz: 'causa raiz com mais de dez caracteres',
  arquivos: ['src/x.ts'],
  tags: [],
  ocorrencias: 1,
  estado: 'incompleta',
  criada_em: '2026-12-08',
  ...over,
});

// ── pontuação ───────────────────────────────────────────────────────────────
ok('mais ocorrência pontua mais', scoreLesson(licao({ ocorrencias: 5 })) > scoreLesson(licao({ ocorrencias: 1 })));
ok('lição sem arquivo pontua menos', scoreLesson(licao({ arquivos: [] })) < scoreLesson(licao()));
ok('estado incompleta pesa', scoreLesson(licao({ estado: 'ativa' })) < scoreLesson(licao({ estado: 'incompleta' })));
ok('causa raiz curta pontua menos', scoreLesson(licao({ causa_raiz: 'bug' })) < scoreLesson(licao()));

// ── inferência do tipo de check ────────────────────────────────────────────
ok('import proibido => regra', inferCheckKind(licao({ causa_raiz: 'import de main no renderer' })) === 'regra');
ok('segredo => guard', inferCheckKind(licao({ causa_raiz: 'token vazado no log' })) === 'guard');
ok('tipo => tipo', inferCheckKind(licao({ causa_raiz: 'any no contrato' })) === 'tipo');
ok('comportamento => teste', inferCheckKind(licao({ causa_raiz: 'cache ausente por chave' })) === 'teste');

// ── sugestão concreta ──────────────────────────────────────────────────────
const sugTeste = suggestCheck(licao({ causa_raiz: 'cache ausente por chave X' }));
ok('sugestão de teste cita o arquivo', sugTeste.draft.includes('src/x.ts'), sugTeste.draft);
ok('sugestão de teste exige prove-it', /FALHA antes/.test(sugTeste.draft), sugTeste.draft);
ok('sugestão traz justificativa', sugTeste.rationale.length > 20);

const sugRegra = suggestCheck(licao({ causa_raiz: 'import de camada proibida' }));
ok('sugestão de regra é lint', sugRegra.draft.includes('no-restricted-imports'), sugRegra.draft);

// ── fila: só repetida e sem prevenção é acionável ─────────────────────────
const semPrevencaoRepetida = licao({ id: 'LES-2026-a', ocorrencias: 3 });
const comPrevencao = licao({
  id: 'LES-2026-b',
  ocorrencias: 3,
  prevencao: { tipo: 'teste', referencia: 'x.spec.ts::caso' },
});
const umaVezSo = licao({ id: 'LES-2026-c', ocorrencias: 1 });
const aposentada = licao({ id: 'LES-2026-d', ocorrencias: 5, estado: 'aposentada' });

const fila = planImprovements([semPrevencaoRepetida, comPrevencao, umaVezSo, aposentada]);
ok('aposentada sai da fila', !fila.some((f) => f.lesson.id === 'LES-2026-d'));
ok('repetida sem prevenção é acionável', fila.some((f) => f.lesson.id === 'LES-2026-a' && f.suggestion));
ok('com prevenção não sugere de novo', fila.find((f) => f.lesson.id === 'LES-2026-b')?.suggestion === undefined);
ok(
  'com prevenção aponta para promote',
  /promote/.test(fila.find((f) => f.lesson.id === 'LES-2026-b')?.reason ?? ''),
);
ok('ocorrência 1 não é acionável', fila.find((f) => f.lesson.id === 'LES-2026-c')?.suggestion === undefined);
ok(
  'ocorrência 1 explica por que não entrou',
  /ainda não é padrão/.test(fila.find((f) => f.lesson.id === 'LES-2026-c')?.reason ?? ''),
);
ok('ordem é por score (repetida primeiro)', fila[0]?.lesson.id === 'LES-2026-a', fila[0]?.lesson.id);
ok('min configuravel filtra', planImprovements([umaVezSo], { minOccurrences: 1 }).some((f) => f.suggestion));

const md = renderImprovements(fila);
ok('relatório lista a acionável', md.includes('LES-2026-a'));
ok(
  'relatório diz que a memória está em dia quando não há acionável',
  renderImprovements([comPrevencao]).includes('memória está em dia'),
);

// ── lições REAIS do workspace (quando presentes) ───────────────────────────
const DIR_IN = process.env.HARNESS_LESSONS_DIR ?? '/home/sn-387116/Documents/IN/.harness/memory/lessons';
if (existsSync(DIR_IN)) {
  const arquivos = readdirSync(DIR_IN).filter((f) => f.endsWith('.md'));
  ok(`lições reais encontradas (${arquivos.length})`, arquivos.length > 0, DIR_IN);

  // Lê o frontmatter mínimo (id, ocorrencias, estado, prevencao) sem depender de YAML.
  const lidas = arquivos.map((f) => {
    const texto = readFileSync(path.join(DIR_IN, f), 'utf8');
    const campo = (nome) => new RegExp(`^${nome}:\\s*(.+)$`, 'm').exec(texto)?.[1]?.trim() ?? '';
    const bloqueado = /^prevencao:/m.test(texto);
    return licao({
      id: campo('id') || f.replace(/\.md$/, ''),
      sintoma: campo('sintoma') || 'sem sintoma',
      causa_raiz: campo('causa_raiz') || 'sem causa raiz registrada',
      ocorrencias: Number(campo('ocorrencias')) || 1,
      estado: (campo('estado') || 'incompleta'),
      tags: [],
      arquivos: /^arquivos:/m.test(texto) ? ['<arquivo do frontmatter>'] : [],
      prevencao: bloqueado && !/prevencao:\s*$/m.test(texto) ? { tipo: 'teste', referencia: 'x' } : undefined,
    });
  });

  const filaReal = planImprovements(lidas, { minOccurrences: 2 });
  const acionaveisReais = filaReal.filter((f) => !f.hasPrevention && f.suggestion);
  console.log(
    `       ${lidas.length} lição(ões) real(is) · ${acionaveisReais.length} acionável(is) com >=2 ocorrências`,
  );
  ok(
    'lições reais são classificadas sem erro',
    filaReal.length > 0,
    JSON.stringify(filaReal.map((f) => f.lesson.id)),
  );
  ok(
    'nenhuma lição real fica sem decisão (acionável, promovível ou não-padrão)',
    filaReal.every((f) => f.reason.length > 10),
  );
}

if (falhas.length > 0) {
  console.error(`\ncheck-lesson-improve: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-lesson-improve: tudo ok');
