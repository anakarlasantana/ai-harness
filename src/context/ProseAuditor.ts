/**
 * ProseAuditor — quantifica a dívida de prosa de um repositório.
 *
 * FUNDAMENTO (Lauren Tan, "All Code Is Slop (Except Mine)", 2:02):
 *
 *   A pirâmide invertida de confiança, do mais forte ao mais fraco:
 *     1. código determinístico (API, arquitetura, refactor, lint, tipos, testes)
 *     2. verificação em runtime e formal
 *     3. prosa (regras, skills, AGENTS.md)
 *
 *   "Turn a correction into a deterministic check instead of another line in
 *    AGENTS.md."
 *
 * PROBLEMA REAL MEDIDO: o IN tem 79 regras em prosa no AGENTS_RULES.md do
 * backend e apenas 3 regras de lint customizadas. Toda regra que poderia ser
 * lint vira dependência de o agente LEMBRAR — e ele não lembra.
 *
 * Este módulo lê as regras em prosa do alvo, classifica cada uma como
 * lint-ável (e com qual regra) ou "exige julgamento", e devolve o relatório.
 * Nada é escrito: é diagnóstico para virar MR.
 */

export type ProseVerdict = 'lint-existente' | 'lint-nova' | 'julgamento';

export interface AuditedRule {
  /** Texto original da regra em prosa. */
  texto: string;
  /** LINHA DE ORIGEM no arquivo (`docs/ai/AGENTS_RULES.md:12`). */
  origem: string;
  verdict: ProseVerdict;
  /** Regra de lint que substituiria a prosa. */
  lintRule?: string;
  /** Config sugerida (quando `lint-nova`). */
  sugestao?: string;
  /** Por que não dá para converter (quando `julgamento`). */
  motivo?: string;
}

export interface ProseReport {
  arquivo: string;
  total: number;
  lintExistente: AuditedRule[];
  lintNova: AuditedRule[];
  julgamento: AuditedRule[];
}

/**
 * Catálogo de conversões conhecidas: trecho em prosa → regra de lint.
 * É a camada 1 da pirâmide. Cada entrada é uma correção que deixa de depender
 * de o agente lembrar.
 */
const CONVERSOES: { padrao: RegExp; lint: string; sugestao: string; existentePorPadrao?: boolean }[] = [
  {
    padrao: /`any`|no-explicit-any|any\s*\(|use\s+`any`/i,
    lint: '@typescript-eslint/no-explicit-any',
    sugestao: "'@typescript-eslint/no-explicit-any': 'error'",
    existentePorPadrao: true,
  },
  {
    padrao: /PrismaService/i,
    lint: 'no-restricted-imports',
    sugestao:
      "'no-restricted-imports': ['error', { paths: [{ name: '@prisma/client', message: 'PrismaService só em infra/database/prisma' }] }]",
  },
  {
    padrao: /barrel|index\.ts.*reexport/i,
    lint: 'import/no-internal-modules',
    sugestao: "'import/no-internal-modules': ['error', { allow: ['**/index.ts'] }]",
  },
  {
    padrao: /console\.log|console\./i,
    lint: 'no-console',
    sugestao: "'no-console': ['error', { allow: ['warn', 'error'] }]",
    existentePorPadrao: true,
  },
  {
    padrao: /throw|exceç|exception.*use.?case|Either/i,
    lint: 'no-restricted-syntax',
    sugestao:
      "'no-restricted-syntax': ['error', { selector: 'ThrowStatement', message: 'Use cases retornam Either, não lançam' }]",
  },
  {
    padrao: /nomenclatura|file name.*class|kebab-case/i,
    lint: 'check-file/filename-naming-convention',
    sugestao: "'check-file/filename-naming-convention': ['error', { '**/*.ts': 'KEBAB_CASE' }]",
  },
  {
    padrao: /import.*camada|layer|boundary|fronteira/i,
    lint: 'no-restricted-imports',
    sugestao: "'no-restricted-imports': ['error', { patterns: [{ group: ['**/infra/**'], message: 'domínio não depende de infra' }] }]",
  },
];

/** Regras que exigem julgamento humano — não viram lint. */
const JULGAMENTO = /simpl|quando.*dúvida|prefer|reuse|reuso|abstração|clar|legível|trade.?off/i;

export class ProseAuditor {
  /** Extrai as regras numeradas/marcadas de um arquivo de prosa. */
  static extrairRegras(conteudo: string, arquivo: string): AuditedRule[] {
    const regras: AuditedRule[] = [];
    const linhas = conteudo.split('\n');

    linhas.forEach((linha, indice) => {
      const m = /^\s*(\d+)\.\s+(.+)$/.exec(linha) ?? /^\s*[-*]\s+(?:\[.\]\s+)?(.+)$/.exec(linha);
      const texto = m?.[2] ?? m?.[1];
      if (!texto || texto.length < 12) return;

      regras.push(ProseAuditor.classificar(texto.trim(), `${arquivo}:${indice + 1}`));
    });

    return regras;
  }

  /** Classifica uma regra em prosa: lint existente, lint nova, ou julgamento. */
  static classificar(texto: string, origem: string): AuditedRule {
    const conversao = CONVERSOES.find((c) => c.padrao.test(texto));

    if (conversao) {
      return {
        texto,
        origem,
        verdict: conversao.existentePorPadrao ? 'lint-existente' : 'lint-nova',
        lintRule: conversao.lint,
        sugestao: conversao.sugestao,
      };
    }

    if (JULGAMENTO.test(texto)) {
      return {
        texto,
        origem,
        verdict: 'julgamento',
        motivo: 'depende de contexto/trade-off — mantenha em prosa (camada 3)',
      };
    }

    return {
      texto,
      origem,
      verdict: 'julgamento',
      motivo: 'sem conversão conhecida — avaliar manualmente',
    };
  }

  /** Relatório completo de um arquivo de prosa. */
  static auditar(conteudo: string, arquivo: string): ProseReport {
    const regras = ProseAuditor.extrairRegras(conteudo, arquivo);

    return {
      arquivo,
      total: regras.length,
      lintExistente: regras.filter((r) => r.verdict === 'lint-existente'),
      lintNova: regras.filter((r) => r.verdict === 'lint-nova'),
      julgamento: regras.filter((r) => r.verdict === 'julgamento'),
    };
  }
}
