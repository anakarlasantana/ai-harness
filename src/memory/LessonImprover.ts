import type { LessonFront, PreventionKind } from './LessonRecord.js';

/**
 * LessonImprover — a correção que se repete vira check, não parágrafo.
 *
 * FUNDAMENTO (Lauren Tan, "All Code Is Slop", 2:58):
 *   "whenever you're correcting your agent, think about how you can make that a
 *    deterministic check instead of adding another line to your rules or your
 *    AGENTS.md"
 *
 * O `LessonStore` guarda a lição; o `LessonPromoter` gera o artefato **quando a
 * lição já tem prevenção declarada**. Este módulo cobre o caso mais comum e mais
 * perigoso: a lição **sem** prevenção que já se repetiu. Antes ela ficava em
 * prosa e voltava; agora é priorizada por recorrência e recebe uma **sugestão de
 * check** concreta, derivada da causa raiz.
 *
 * Nada é escrito aqui: o resultado é o plano de promoção (o quê, por quê, com
 * qual prioridade). Quem escreve é `promote --emit`, com decisão humana.
 */

export type ImprovementKind = PreventionKind;

export interface CheckSuggestion {
  kind: ImprovementKind;
  /** Uma linha: o que o check faz. */
  summary: string;
  /** Esboço do artefato (teste/lint/guard/tipo). */
  draft: string;
  /** Por que ESTE tipo de check (e não outro). */
  rationale: string;
}

export interface ImprovableLesson {
  lesson: LessonFront;
  hasPrevention: boolean;
  /** Prioridade calculada: repetição pesa mais que arquivo conhecido. */
  score: number;
  suggestion?: CheckSuggestion;
  reason: string;
}

export interface ImproveOptions {
  /** Ocorrências mínimas para entrar na fila (default 2: repetiu, não é acaso). */
  minOccurrences?: number;
  /** Teto de itens no relatório (custo de leitura). */
  maxItems?: number;
}

/**
 * Pontua a lição.
 *
 * Repetição é o sinal mais forte (ExpeL): mesma causa raiz voltando. Arquivo
 * conhecido pesa porque permite checar no lugar certo; causa raiz genérica
 * indica lição mal registrada e não deve subir na fila.
 */
export function scoreLesson(lesson: LessonFront): number {
  const ocorrencias = lesson.ocorrencias ?? 1;
  const temArquivo = (lesson.arquivos?.length ?? 0) > 0 ? 2 : 0;
  const temCausa = lesson.causa_raiz.trim().length > 10 ? 1 : 0;
  const incompleta = lesson.estado === 'incompleta' ? 3 : 0;

  return ocorrencias * 3 + temArquivo + temCausa + incompleta;
}

/**
 * Deriva o tipo de check a partir da causa raiz.
 *
 * A ordem importa: segurança e dependência vêm primeiro porque são as que
 * causam dano quando passam; comportamento vem antes de estilo.
 */
export function inferCheckKind(lesson: LessonFront): ImprovementKind {
  const alvo = `${lesson.causa_raiz} ${lesson.sintoma} ${(lesson.tags ?? []).join(' ')}`.toLowerCase();

  if (/\b(import|depend[êe]ncia|camada|layer|proibid)/.test(alvo)) return 'regra';
  if (/\b(segredo|token|credencial|senha|autoriza|permiss)/.test(alvo)) return 'guard';
  if (/\b(tipo|tipagem|any|undefined|null|contrato)/.test(alvo)) return 'tipo';
  return 'teste';
}

/** Monta a sugestão de check para a lição. */
export function suggestCheck(lesson: LessonFront): CheckSuggestion {
  const kind = inferCheckKind(lesson);
  const arquivo = lesson.arquivos?.[0] ?? '<arquivo>';
  const identificador = lesson.id.replace(/^LES-\d{4}-/, '').replace(/[^a-zA-Z]/g, '') || 'Licao';

  if (kind === 'regra') {
    return {
      kind,
      summary: `lint: proibir "${lesson.causa_raiz}"`,
      draft: [
        '// eslint (ou equivalente) — regra derivada de lição',
        `// lição: ${lesson.id}`,
        "'no-restricted-imports': ['error', { patterns: ['<padrão proibido>'] }],",
      ].join('\n'),
      rationale: 'import/dependência proibida é verificável por análise estática, sem rodar o produto',
    };
  }

  if (kind === 'guard') {
    return {
      kind,
      summary: `guard: bloquear "${lesson.causa_raiz}"`,
      draft: [
        '// audit.expectations.blocked no .harness/context.json do alvo',
        '"blocked": ["<padrão da ação proibida>"]',
        `// lição: ${lesson.id}`,
      ].join('\n'),
      rationale: 'ação proibida precisa ser interrompida antes de acontecer — prosa não interrompe',
    };
  }

  if (kind === 'tipo') {
    return {
      kind,
      summary: `tipo: tornar "${lesson.causa_raiz}" impossível de compilar errado`,
      draft: [
        '// tipo derivado da lição (o erro deixa de compilar)',
        `// lição: ${lesson.id}`,
        `export type ${identificador} = never; // refine com o tipo real`,
      ].join('\n'),
      rationale: 'se o erro é de forma de dado, o compilador é mais barato que qualquer teste',
    };
  }

  return {
    kind,
    summary: `teste: reproduzir "${lesson.sintoma}" em ${arquivo}`,
    draft: [
      '// teste que FALHA antes e passa depois (prove-it)',
      `// lição: ${lesson.id}`,
      `describe('${lesson.sintoma}', () => {`,
      `  it('não reproduz: ${lesson.causa_raiz}', async () => {`,
      `    // arrange com o cenário de ${arquivo}`,
      '    // act',
      '    // assert: o sintoma não acontece',
      '  });',
      '});',
    ].join('\n'),
    rationale: 'o sintoma é comportamental: só um teste que reproduz o caminho prova a correção',
  };
}

/**
 * Fila de melhoria: lições que já se repetiram e **não** têm prevenção.
 *
 * `minOccurrences` = 2 por default: uma vez é acaso, duas é padrão.
 */
export function planImprovements(lessons: LessonFront[], opts: ImproveOptions = {}): ImprovableLesson[] {
  const minimo = opts.minOccurrences ?? 2;
  const teto = opts.maxItems ?? 20;
  const fila: ImprovableLesson[] = [];

  for (const lesson of lessons) {
    if (lesson.estado === 'aposentada') continue;

    const hasPrevention = Boolean(lesson.prevencao);
    const ocorrencias = lesson.ocorrencias ?? 1;
    const score = scoreLesson(lesson);

    if (hasPrevention) {
      fila.push({
        lesson,
        hasPrevention: true,
        score,
        reason: `prevenção já declarada (${lesson.prevencao?.tipo}); use \`ai ops lessons promote ${lesson.id}\``,
      });
      continue;
    }

    if (ocorrencias < minimo) {
      fila.push({
        lesson,
        hasPrevention: false,
        score,
        reason: `ocorrência ${ocorrencias} < ${minimo}: ainda não é padrão (registre mais ou descarte)`,
      });
      continue;
    }

    const suggestion = suggestCheck(lesson);
    fila.push({
      lesson,
      hasPrevention: false,
      score,
      suggestion,
      reason: `repetiu ${ocorrencias}x sem prevenção — sugestão: ${suggestion.kind}`,
    });
  }

  return fila.sort((a, b) => b.score - a.score).slice(0, teto);
}

/** Renderiza a fila para o CLI. */
export function renderImprovements(fila: ImprovableLesson[]): string {
  const acionaveis = fila.filter((f) => !f.hasPrevention && f.suggestion);
  const l: string[] = [];

  l.push(`# Fila de melhoria — ${acionaveis.length} acionável(is) de ${fila.length} analisada(s)`);
  l.push('');

  if (acionaveis.length === 0) {
    l.push(
      fila.length === 0
        ? '_Nenhuma lição registrada._'
        : '_Nenhuma lição repetida sem prevenção: a memória está em dia._',
    );
  }

  for (const item of acionaveis) {
    l.push(`## ${item.lesson.id} (score ${item.score})`);
    l.push('');
    l.push(`**Sintoma:** ${item.lesson.sintoma}`);
    l.push(`**Causa raiz:** ${item.lesson.causa_raiz}`);
    l.push(`**Motivo da fila:** ${item.reason}`);
    if (item.suggestion) {
      l.push('');
      l.push(`**Check sugerido (${item.suggestion.kind}):** ${item.suggestion.summary}`);
      l.push(`_${item.suggestion.rationale}_`);
      l.push('');
      l.push('```');
      l.push(item.suggestion.draft);
      l.push('```');
    }
    l.push('');
  }

  const comPrevencao = fila.filter((f) => f.hasPrevention);
  if (comPrevencao.length > 0) {
    l.push(`## Já têm prevenção (${comPrevencao.length}) — use \`ai ops lessons promote\``);
    for (const i of comPrevencao) l.push(`- ${i.lesson.id}: ${i.lesson.prevencao?.tipo}`);
  }

  return l.join('\n');
}
