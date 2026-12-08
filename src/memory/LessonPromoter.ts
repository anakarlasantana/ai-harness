import type { LessonFront } from './LessonRecord.js';

/**
 * LessonPromoter — transforma uma lição em algo que o agente NÃO consegue ignorar.
 *
 * FUNDAMENTO (Lauren Tan, "All Code Is Slop (Except Mine)", 2:58):
 *
 *   "whenever you're correcting your agent, think about how you can make that a
 *    deterministic check instead of adding another line to your rules or your
 *    AGENTS.md"
 *
 * A pirâmide dela, do mais forte para o mais fraco:
 *   1. código (API, arquitetura, lint, tipos, testes)
 *   2. verificação em runtime / formal
 *   3. prosa (regras, skills, AGENTS.md)
 *
 * Este módulo move a correção para a camada 1. Cada `prevencao.tipo` gera um
 * artefato diferente, e NENHUM deles é texto solto:
 *
 *   teste → arquivo .spec.ts que falha antes e passa depois
 *   regra → regra de ESLint que reprova a construção proibida
 *   guard → bloco de shell que reprova no gate
 *   tipo  → tipo/união que torna o erro impossível (poka-yoke)
 *
 * O promoter NUNCA escreve no alvo por conta própria: ele devolve artefatos
 * (`PromotedArtifact[]`) e quem grava é o comando, com `--emit`.
 */

export type ArtifactKind = 'test' | 'lint-rule' | 'guard' | 'type';

export interface PromotedArtifact {
  kind: ArtifactKind;
  /** Caminho relativo ao alvo (só quando `write` é permitido). */
  path: string;
  /** Conteúdo completo do arquivo/bloco. */
  content: string;
  /** Por que este artefato impede a repetição (vai no relatório). */
  rationale: string;
  /** `true` quando o arquivo já existe e o conteúdo deve ser mesclado à mão. */
  merge?: boolean;
}

export interface PromoteOptions {
  /** Raiz do alvo (para inferir caminhos de teste e de lint). */
  targetRoot: string;
  /** Repo da lição (`sin.backend`, `sin.frontend`), quando conhecido. */
  repo?: string;
}

export class LessonPromoter {
  constructor(private readonly options: PromoteOptions) {}

  /** Gera o(s) artefato(s) que impedem a repetição desta lição. */
  promote(lesson: LessonFront): PromotedArtifact[] {
    if (!lesson.prevencao) {
      throw new Error(
        `${lesson.id}: lição incompleta — registre \`prevencao\` antes de promover (sem prevenção não há o que executar).`,
      );
    }

    switch (lesson.prevencao.tipo) {
      case 'teste':
        return [this.buildTest(lesson)];
      case 'regra':
        return [this.buildLintRule(lesson)];
      case 'guard':
        return [this.buildGuard(lesson)];
      case 'tipo':
        return [this.buildType(lesson)];
    }
  }

  /**
   * `tipo: teste` — arquivo de teste que reproduz o erro.
   * Regra da Tan: o teste tem de FALHAR na versão antiga e passar na nova.
   */
  private buildTest(lesson: LessonFront): PromotedArtifact {
    const referencia = lesson.prevencao?.referencia ?? '';
    const [arquivo, caso] = referencia.split('::');
    const path = arquivo && arquivo.includes('.') ? arquivo : `src/${slug(lesson.sintoma)}.spec.ts`;

    return {
      kind: 'test',
      path,
      rationale: `teste que reproduz "${lesson.sintoma}" — deve falhar antes da correção`,
      merge: true,
      content: [
        `// Lição ${lesson.id} — ${lesson.sintoma}`,
        `// Causa raiz: ${lesson.causa_raiz}`,
        `// Este teste deve FALHAR na versão com o defeito e passar após a correção.`,
        `describe('${escapar(lesson.sintoma)}', () => {`,
        `  it('${escapar(caso ?? 'não reproduz o defeito registrado')}', () => {`,
        `    // TODO: reproduzir o cenário exato antes de implementar a correção.`,
        `    expect(true).toBe(false);`,
        `  });`,
        `});`,
        ``,
      ].join('\n'),
    };
  }

  /**
   * `tipo: regra` — regra de ESLint. É a camada mais forte que não exige
   * mudar código de produto: reprova a construção em toda a base.
   */
  private buildLintRule(lesson: LessonFront): PromotedArtifact {
    const chave = `lesson-${slug(lesson.sintoma).slice(0, 40)}`;
    const restricao = inferirRestricao(lesson);

    return {
      kind: 'lint-rule',
      path: '.eslintrc.json',
      rationale: `regra que reprova a construção de "${lesson.sintoma}" em código novo`,
      merge: true,
      content: [
        `// Lição ${lesson.id} — ${lesson.sintoma}`,
        `// Causa raiz: ${lesson.causa_raiz}`,
        `// Mesclar em .eslintrc.json → rules:`,
        JSON.stringify({ [chave]: restricao }, null, 2),
        ``,
      ].join('\n'),
    };
  }

  /**
   * `tipo: guard` — bloco de shell para o gate do repositório.
   * Roda junto do `verify ready`, antes do merge.
   */
  private buildGuard(lesson: LessonFront): PromotedArtifact {
    const id = slug(lesson.sintoma).slice(0, 32);

    return {
      kind: 'guard',
      path: 'scripts/verify-ready.sh',
      rationale: `guard que reprova o gate quando "${lesson.sintoma}" reaparece`,
      merge: true,
      content: [
        `# Lição ${lesson.id} — ${lesson.sintoma}`,
        `# Causa raiz: ${lesson.causa_raiz}`,
        `# Falha o gate se o padrão proibido voltar ao código.`,
        `guard_${id}() {`,
        `  if grep -rq '${escaparShell(lesson.prevencao?.referencia ?? '')}' \"$REPO/src\" 2>/dev/null; then`,
        `    fail \"${escaparShell(lesson.sintoma)} (lição ${lesson.id})\"`,
        `  fi`,
        `}`,
        ``,
      ].join('\n'),
    };
  }

  /**
   * `tipo: tipo` — poka-yoke: um tipo que torna o erro IMPOSSÍVEL de escrever.
   * É a forma mais forte: não se corrige o erro, remove-se a possibilidade dele.
   */
  private buildType(lesson: LessonFront): PromotedArtifact {
    const nome = pascal(lesson.sintoma).slice(0, 40);

    return {
      kind: 'type',
      path: `src/types/${slug(lesson.sintoma).slice(0, 40)}.ts`,
      rationale: `tipo que impede representar o estado inválido de "${lesson.sintoma}"`,
      content: [
        `// Lição ${lesson.id} — ${lesson.sintoma}`,
        `// Causa raiz: ${lesson.causa_raiz}`,
        `//`, 
        `// Poka-yoke: o tipo abaixo remove a possibilidade de escrever o estado`,
        `// inválido, em vez de depender de quem lembra da regra.`,
        `//`, 
        `// TODO: estreitar a união com os estados reais do domínio.`,
        `export type ${nome} = never;`,
        ``,
      ].join('\n'),
    };
  }
}

/** Inferir a restrição de lint a partir da causa raiz da lição. */
export function inferirRestricao(lesson: LessonFront): Record<string, unknown> {
  const alvo = `${lesson.causa_raiz} ${lesson.tags.join(' ')}`.toLowerCase();

  // Import proibido entre camadas (padrão do exemplo Electron main/renderer da Tan).
  const importProibido = /import|depend[eê]ncia|camada|layer/.test(alvo);
  if (importProibido && lesson.arquivos.length > 0) {
    return {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: [derivarPadrao(lesson.arquivos[0] ?? '')], message: lesson.causa_raiz }] },
      ],
    };
  }

  // `any` e construções que o TypeScript reprova melhor que a prosa.
  if (/\bany\b/.test(alvo)) {
    return { '@typescript-eslint/no-explicit-any': 'error' };
  }

  // Chamada repetida / requisição duplicada: proibir no local apontado.
  if (/duplic|duas vezes|2x/.test(alvo)) {
    return {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.name=/^fetch/]',
          message: `${lesson.causa_raiz} — centralize a chamada (lição ${lesson.id}).`,
        },
      ],
    };
  }

  // Fallback: reprova o identificador citado na causa.
  const simbolo = /[A-Za-z_][A-Za-z0-9_]{3,}/.exec(lesson.causa_raiz)?.[0] ?? 'TODO';

  return {
    'no-restricted-syntax': [
      'error',
      { selector: `Identifier[name='${simbolo}']`, message: lesson.causa_raiz },
    ],
  };
}

/**
 * Patch do `docs/ai/LESSONS.md` no alvo — a memória durável.
 * OpenAI harness engineering: "repository knowledge is the system of record".
 */
export function buildLessonsDocPatch(lessons: LessonFront[]): PromotedArtifact {
  const linhas = [
    '# Lições aprendidas',
    '',
    '> Esta lista é **lida pelos agentes** antes de implementar. Cada item tem uma',
    '> prevenção executável — não é conselho, é o que impede a repetição.',
    '',
    '| ID | Sintoma | Causa raiz | Prevenção |',
    '| :--- | :--- | :--- | :--- |',
  ];

  for (const l of lessons) {
    const p = l.prevencao
      ? `${l.prevencao.tipo}: \`${l.prevencao.referencia}\``
      : '_pendente_ (não injetada)'; 
    linhas.push(`| ${l.id} | ${l.sintoma} | ${l.causa_raiz} | ${p} |`);
  }

  linhas.push('');

  return {
    kind: 'guard',
    path: 'docs/ai/LESSONS.md',
    merge: true,
    rationale: 'memória durável no repositório (system of record) — o agente lê antes de codar',
    content: linhas.join('\n'),
  };
}

function derivarPadrao(arquivo: string): string {
  const partes = arquivo.split('/');
  return partes.length > 2 ? `**/${partes.slice(1, 3).join('/')}/**` : `**/${partes[0] ?? 'modulo'}/**`;
}

function slug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function pascal(texto: string): string {
  return slug(texto)
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
}

function escapar(texto: string): string {
  return texto.replace(/'/g, "\\'");
}

function escaparShell(texto: string): string {
  return texto.replace(/["'$`\\]/g, '');
}
