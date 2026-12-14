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
  /** Teto de tokens do bloco final (default 400 — contexto barato). */
  budgetTokens?: number;
  /** Repo da task (`sin.backend`), quando houver. */
  repo?: string;
}

const DEFAULT_MAX_LINES = 40;
const DEFAULT_BUDGET_TOKENS = 400;

export class GraphContext {
  private readonly graph: GraphQuery;
  private readonly maxLines: number;
  private readonly budgetTokens: number;
  private readonly repo?: string;

  constructor(graph: GraphQuery, options: GraphContextOptions = {}) {
    this.graph = graph;
    this.maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
    this.budgetTokens = options.budgetTokens ?? DEFAULT_BUDGET_TOKENS;
    this.repo = options.repo;
  }

  /**
   * Bloco `# Contexto do grafo` para o objetivo informado.
   * Retorna '' quando o grafo não está disponível ou não respondeu.
   *
   * ESTRATÉGIA (medida no /IN): `graphify query` com frase longa devolve ruído
   * (README, .prettierrc, nós de doc) e corta em 10 de 448 nós. Então:
   *   1. se o objetivo cita SÍMBOLO, usa `explain` + `affected` (precisos:
   *      devolvem `arquivo:linha` de quem consome);
   *   2. senão, `query` com pergunta CURTA (<= 4 termos) e só arquivos de
   *      código em `src/` (filtra doc, json, e2e-spec); teto de 400 tokens.
   */
  async blockFor(objetivo: string): Promise<string> {
    if (!this.graph.available(this.repo)) return '';

    const simbolos = extrairSimbolos(objetivo).slice(0, 2);
    const pergunta = compactQuestion(objetivo);
    if (simbolos.length === 0 && !pergunta) return '';

    const resultados = simbolos.length
      ? await Promise.all([
          ...simbolos.map((s) => this.graph.explain(s, this.repo)),
          ...simbolos.slice(0, 1).map((s) => this.graph.affected(s, this.repo)),
        ])
      : [await this.graph.query(pergunta, this.repo)];

    const linhas: string[] = ['# Contexto do grafo (consulte antes de ler arquivos)'];
    if (simbolos.length) linhas.push(`Símbolo: ${simbolos.join(', ')}`);
    else linhas.push(`Pergunta: ${pergunta}`);

    let tokens = linhas.join('\n').length / 4;

    for (const resultado of resultados) {
      if (resultado.text.length === 0) continue;
      for (const linha of extrairLinhasUteis(resultado.text, { onlySrc: true })) {
        if (linhas.length >= this.maxLines) break;
        const custo = (linha.length + 1) / 4;
        if (tokens + custo > this.budgetTokens) break;
        linhas.push(linha);
        tokens += custo;
      }
    }

    if (linhas.length <= 2) return '';

    linhas.push('');
    linhas.push(
      'Regra: use as referências acima para abrir APENAS os arquivos relevantes. ' +
        'Leitura em massa é o último recurso.',
    );

    return linhas.join('\n');
  }
}

const PALAVRAS_VAZIAS = new Set([
  'para', 'com', 'sem', 'dos', 'das', 'que', 'uma', 'por', 'mais', 'como', 'quando',
  'this', 'that', 'with', 'from', 'editar', 'implementar', 'corrigir', 'criar',
  'ajustar', 'refatorar', 'alterar', 'ajustar', 'improve', 'update', 'change',
]);

/**
 * Reduz o objetivo a uma pergunta CURTA (<= 4 termos) e pesquisável.
 * Frase longa vira BFS raso e ruidoso no graphify (448 nós, 10 mostrados);
 * 3-4 termos de domínio devolvem o subgrafo certo.
 */
export function compactQuestion(objetivo: string): string {
  const limpo = objetivo
    .replace(/`[^`]*`/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const termos = [...new Set(limpo.split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !PALAVRAS_VAZIAS.has(t)))];
  return termos.slice(0, 4).join(' ');
}

/** Símbolos em CamelCase/backtick do objetivo — o que merece um `explain`. */
export function extrairSimbolos(objetivo: string): string[] {
  const simbolos = new Set<string>();

  for (const bruto of objetivo.match(/`([A-Za-z_][A-Za-z0-9_.]{2,})`/g) ?? []) {
    simbolos.add(bruto.replace(/`/g, ''));
  }
  for (const bruto of objetivo.match(/\b[A-Z][a-zA-Z0-9]{3,}(?:UseCase|Repository|Service|Controller|Modal|Composable|Helper|Mapper|Presenter|Entity|Card|Store|Tab|Table|Cursor|Form|Dialog)\b/g) ?? []) {
    simbolos.add(bruto);
  }
  // PascalCase comprido (>= 10 chars) que não é sigla: provável símbolo.
  for (const bruto of objetivo.match(/\b[A-Z][a-zA-Z0-9]{9,}\b/g) ?? []) {
    simbolos.add(bruto);
  }

  return [...simbolos];
}

/**
 * Mantém as referências que o modelo consegue usar, em formato compacto
 * `- caminho:linha` (arquivo de código) + o nome do símbolo quando houver.
 *
 * Formatos parseados (medidos no graphify do /IN):
 *   query:    `NODE <label> [src=<path> loc=L<n> community=]`
 *   explain:  `  <-- <label> [rel] [EXTRACTED] <path>:L<n>` / `  --> ...`
 *   affected: `- <label> [rel] <path>:L<n>`
 * Descarta contagem, avisos, `[!]` e (com `onlySrc`) todo caminho fora de
 * `src/` — README, `.json`, `.prettierrc` são ruído comprovado.
 */
export function extrairLinhasUteis(texto: string, opts: { onlySrc?: boolean } = {}): string[] {
  const uteis: string[] = [];
  const vistos = new Set<string>();

  const aceitar = (caminho: string): boolean => {
    if (!caminho) return false;
    if (opts.onlySrc && !/(^|\/)src\//.test(caminho)) return false;
    if (opts.onlySrc && /\.(spec|test|e2e-spec)\.\w+$/.test(caminho)) return false;
    return true;
  };
  const push = (caminho: string, label?: string): void => {
    if (!aceitar(caminho)) return;
    const chave = caminho;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    uteis.push(label && !label.startsWith('.') ? `- \`${caminho}\` — ${label}` : `- \`${caminho}\``);
  };

  for (const linha of texto.split('\n')) {
    const limpa = linha.trim();
    if (!limpa) continue;
    if (/^\[!\]/.test(limpa)) continue;

    // query: NODE <label> [src=<path> loc=L<n> ...]
    const node = /^NODE\s+(.*?)\[src=(\S+)\s+loc=L(\d+)/.exec(limpa);
    if (node?.[2]) {
      push(`${node[2]}:${node[3]}`, (node[1] ?? '').trim());
      continue;
    }

    // explain / affected: ... [rel] ... <path>:L<n>
    const alvo = /^((?:<--|-->|-)\s*)?(.*?)\[([a-z_]+)\](?:\s*\[[A-Z]+\])?\s+(\S+):L(\d+)/.exec(limpa);
    if (alvo?.[4]) {
      const label = (alvo[2] ?? '').trim();
      const rel = alvo[3] ?? '';
      const seta = (alvo[1] ?? '').includes('<--') ? '← ' : (alvo[1] ?? '').includes('-->') ? '→ ' : '';
      push(`${alvo[4]}:${alvo[5]}`, `${seta}${rel} ${label}`.trim());
      continue;
    }

    // PATH/EDGE legado
    if (/^(PATH|EDGE|->)\b/.test(limpa)) {
      const m = /(\S+):L(\d+)/.exec(limpa);
      if (m?.[1]) push(`${m[1]}:${m[2]}`);
    }
  }

  return uteis;
}
