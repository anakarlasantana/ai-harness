import type { LessonFront } from './LessonRecord.js';
import type { LessonStore } from './LessonStore.js';

/**
 * LessonRetriever — escolhe POUCAS lições relevantes para o objetivo da task.
 *
 * O que a pesquisa mostra: despejar todas as lições no prompt degrada o recall
 * ("context rot") e gasta crédito sem ganho. Então:
 *   1. filtra só lições ativas/promovidas (com prevenção verificável);
 *   2. pontua por sobreposição com o objetivo (tags + arquivos + texto);
 *   3. corta no teto (`maxPerPrompt`) e no orçamento de tokens.
 *
 * Sem embeddings: a sobreposição lexical + as tags cobrem o vocabulário do domínio
 * e mantêm o harness sem dependência nova.
 */

export interface LessonRetrieverOptions {
  maxPerPrompt?: number;
  maxTokens?: number;
}

export interface RetrievedLesson {
  id: string;
  sintoma: string;
  causaRaiz: string;
  prevencao: string;
  score: number;
}

const DEFAULT_MAX_PER_PROMPT = 5;
const DEFAULT_MAX_TOKENS = 600;

export class LessonRetriever {
  private readonly store: LessonStore;
  private readonly maxPerPrompt: number;
  private readonly maxTokens: number;

  constructor(store: LessonStore, options: LessonRetrieverOptions = {}) {
    this.store = store;
    this.maxPerPrompt = options.maxPerPrompt ?? DEFAULT_MAX_PER_PROMPT;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  }

  /** Lições ordenadas por relevância para o objetivo (vazio = nada a injetar). */
  retrieve(objetivo: string, arquivos: string[] = []): RetrievedLesson[] {
    const termos = tokenizar(`${objetivo} ${arquivos.join(' ')}`);
    if (termos.size === 0) return [];

    const pontuadas: RetrievedLesson[] = [];

    for (const { front } of this.store.active()) {
      const score = pontuar(front, termos, arquivos);
      if (score <= 0) continue;

      pontuadas.push({
        id: front.id,
        sintoma: front.sintoma,
        causaRaiz: front.causa_raiz,
        prevencao: front.prevencao ? `${front.prevencao.tipo}: ${front.prevencao.referencia}` : '(pendente)',
        score,
      });
    }

    return pontuadas.sort((a, b) => b.score - a.score).slice(0, this.maxPerPrompt);
  }

  /**
   * Bloco pronto para o system prompt. `''` quando não há lição relevante —
   * silêncio é melhor que ruído.
   */
  blockFor(objetivo: string, arquivos: string[] = []): string {
    const licoes = this.retrieve(objetivo, arquivos);
    if (licoes.length === 0) return '';

    const linhas: string[] = ['# Lições deste repositório (evite repetir)'];
    const cabecalho = linhas[0] ?? '';
    let tokens = cabecalho.length / 4;

    for (const licao of licoes) {
      const linha = `- ${licao.sintoma} → ${licao.causaRaiz} (impedido por ${licao.prevencao})`;
      const custo = linha.length / 4;
      if (tokens + custo > this.maxTokens) break;

      linhas.push(linha);
      tokens += custo;
      this.store.touch(licao.id);
    }

    return linhas.length > 1 ? linhas.join('\n') : '';
  }
}

function tokenizar(texto: string): Set<string> {
  return new Set(
    texto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4),
  );
}

function pontuar(front: LessonFront, termos: Set<string>, arquivos: string[]): number {
  let score = 0;

  // Arquivo da task citado na lição é o sinal mais forte (independe de texto).
  const arquivoEmComum = front.arquivos.some((arquivo) =>
    arquivos.some((a) => a.endsWith(arquivo) || arquivo.endsWith(a)),
  );
  if (arquivoEmComum) score += 5;

  // Tag da lição precisa aparecer literalmente no objetivo (peso alto).
  const textoTags = front.tags.map((t) => t.toLowerCase());
  for (const termo of termos) {
    if (textoTags.some((tag) => tag.includes(termo) || termo.includes(tag))) score += 3;
  }

  // Sobreposição de vocabulário: conta termos DISTINTOS, uma vez cada.
  const vocabulario = tokenizar(`${front.sintoma} ${front.causa_raiz}`);
  let comuns = 0;
  for (const termo of termos) if (vocabulario.has(termo)) comuns += 1;
  score += Math.min(comuns, 3);

  // Sem arquivo em comum e sem tag, exige pelo menos 2 termos em comum —
  // senão "cache" num texto qualquer faria a lição vazar para toda task.
  if (!arquivoEmComum && comuns < 2 && score < 3) return 0;

  // Recorrência pesa: lição repetida é causa sistêmica, prioridade de injeção.
  score += Math.min(front.ocorrencias - 1, 3);

  return score;
}

