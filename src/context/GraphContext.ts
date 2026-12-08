import type { GraphQuery, GraphifyConfig } from './GraphQuery.js';

/**
 * GraphContext — monta o bloco de contexto barato do grafo.
 *
 * PROBLEMA: o stage `plan`/`code` precisa saber ONDE olhar. Injetar o repo
 * custa ~150k tokens; grep cego devolve ruído. O grafo devolve um subgrafo
 * focado, e este módulo o converte em ≤ `maxLines` linhas de "ande por aqui".
 *
 * Regra de ouro: se o grafo não responde, devolve string vazia e o harness
 * segue como antes. Grafo é otimização, nunca dependência.
 */

export interface GraphContextOptions {
  graphify?: GraphifyConfig;
  /** Teto de linhas do bloco final (o orçamento de tokens vive no GraphQuery). */
  maxLines?: number;
  /** Repo da task (`sin.backend`), quando houver. */
  repo?: string;
}

const DEFAULT_MAX_LINES = 40;

export class GraphContext {
  private readonly graph: GraphQuery;
  private readonly maxLines: number;
  private readonly repo?: string;

  constructor(graph: GraphQuery, options: GraphContextOptions = {}) {
    this.graph = graph;
    this.maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
    this.repo = options.repo;
  }

  /**
   * Bloco `# Contexto do grafo` para o objetivo informado.
   * Retorna '' quando o grafo não está disponível ou não respondeu.
   */
  async blockFor(objetivo: string): Promise<string> {
    const pergunta = compactQuestion(objetivo);
    if (!pergunta) return '';
    if (!this.graph.available(this.repo)) return '';

    const resultados = await Promise.all([
      this.graph.query(pergunta, this.repo),
      ...extrairSimbolos(objetivo)
        .slice(0, 2)
        .map((simbolo) => this.graph.explain(simbolo, this.repo)),
    ]);

    const respondidos = resultados.filter((r) => r.text.length > 0);
    if (respondidos.length === 0) return '';

    const linhas: string[] = [
      '# Contexto do grafo (consulte antes de ler arquivos)',
      `Pergunta: ${pergunta}`,
      '',
    ];

    for (const resultado of respondidos) {
      for (const linha of extrairLinhasUteis(resultado.text)) {
        linhas.push(linha);
        if (linhas.length >= this.maxLines) break;
      }
      if (linhas.length >= this.maxLines) break;
    }

    if (linhas.length <= 3) return '';

    linhas.push('');
    linhas.push(
      'Regra: use as referências acima para abrir APENAS os arquivos relevantes. ' +
        'Leitura em massa é o último recurso.',
    );

    return linhas.join('\n');
  }
}

/** Reduz o objetivo a uma pergunta curta e pesquisável. */
export function compactQuestion(objetivo: string): string {
  return objetivo
    .replace(/`[^`]*`/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(implementar|corrigir|criar|ajustar|refatorar)\s+/i, '')
    .trim()
    .slice(0, 160);
}

/** Símbolos em CamelCase/backtick do objetivo — o que merece um `explain`. */
export function extrairSimbolos(objetivo: string): string[] {
  const simbolos = new Set<string>();

  for (const bruto of objetivo.match(/`([A-Za-z_][A-Za-z0-9_.]{2,})`/g) ?? []) {
    simbolos.add(bruto.replace(/`/g, ''));
  }
  for (const bruto of objetivo.match(/\b[A-Z][a-zA-Z0-9]{3,}(?:UseCase|Repository|Service|Controller|Modal|Composable|Helper|Mapper|Presenter|Entity)\b/g) ?? []) {
    simbolos.add(bruto);
  }

  return [...simbolos];
}

/**
 * Mantém as linhas que o modelo consegue usar: NODE (arquivo:linha) e
 * cabeçalhos de travessia. Descarta contagem, avisos e ruído de formatação.
 */
export function extrairLinhasUteis(texto: string): string[] {
  const uteis: string[] = [];

  for (const linha of texto.split('\n')) {
    const limpa = linha.trim();
    if (!limpa) continue;
    if (/^\[!\]/.test(limpa)) continue;
    if (/^NODE\s/.test(limpa) || /^(PATH|EDGE|->)\b/.test(limpa)) {
      uteis.push(`- ${limpa.replace(/^NODE\s+/, '')}`);
    }
  }

  return uteis;
}
