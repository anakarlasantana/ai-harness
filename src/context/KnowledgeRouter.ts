import fs from 'node:fs';
import path from 'node:path';

/**
 * KnowledgeRouter — escolhe o recorte de conhecimento do alvo para o objetivo
 * da task e devolve um bloco curto para o system prompt.
 *
 * PROBLEMA: a etapa `spec`/`plan`/`code` precisa saber "onde atua, quem
 * consome, o que já quebrou". Sem isso ela lê arquivo/grep em massa — o
 * caminho mais caro em crédito. A prosa ("consulte o grafo") é camada 3 e
 * ninguém executa; este módulo transforma a regra em contexto injetado pelo
 * código (camada 1).
 *
 * O conhecimento mora no alvo, em `.harness/knowledge/`:
 *   index.json        → [{ area, arquivos, termos, arquivo }]
 *   flows/<area>.md   → entrada → camadas → arquivos-âncora → testes
 *   entities/<x>.md   → modelo de dado → quem consome
 *   hotspots.md       → arquivos que mais quebram (lições + histórico)
 *
 * Pontuação igual à do LessonRetriever (arquivo em comum, termo, tag) — sem
 * embeddings, sem dependência nova. Teto de tokens por bloco: silêncio é
 * melhor que ruído; conhecimento ausente devolve '' e o harness segue.
 */

export interface KnowledgeEntry {
  /** Nome curto da área/fluxo (ex.: "domain:area", "views:itineraries/updates"). */
  area: string;
  /** Arquivos-âncora que o fluxo toca (caminhos relativos ao repo). */
  arquivos: string[];
  /** Termos de domínio que disparam este fluxo (pt-BR do produto). */
  termos: string[];
  /** Arquivo markdown com o detalhe (relativo ao dir de knowledge). */
  arquivo: string;
}

export interface KnowledgeConfig {
  enabled?: boolean;
  dir?: string;
  maxTokens?: number;
  /** Globs de código que o knowledge pode citar (filtra ruído). */
  sourceGlobs?: string[];
  /** Globs de pasta que formam um fluxo (o builder usa). */
  flowGlobs?: string[];
  /** Arquivo(s) de grafo declarado(s) pelo alvo. */
  graphFile?: string;
  /** Repo → grafo, quando o alvo declara `scope`. */
  scope?: Record<string, string>;
}

export interface KnowledgeRouterOptions {
  /** Teto de tokens do bloco final (default 800). */
  maxTokens?: number;
  /** Máximo de fluxos citados no bloco (default 2). */
  maxEntries?: number;
}

const DEFAULT_DIR = '.harness/knowledge';
const DEFAULT_MAX_TOKENS = 800;
const DEFAULT_MAX_ENTRIES = 2;
const INDEX_FILE = 'index.json';

export class KnowledgeRouter {
  private readonly root: string;
  private readonly dir: string;
  private readonly maxTokens: number;
  private readonly maxEntries: number;

  constructor(cwd: string, config: KnowledgeConfig = {}, options: KnowledgeRouterOptions = {}) {
    this.root = cwd;
    this.dir = path.join(cwd, config.dir ?? DEFAULT_DIR);
    this.maxTokens = options.maxTokens ?? config.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  /** Existe índice legível? (checagem barata, sem ler tudo) */
  available(): boolean {
    try {
      return fs.statSync(this.indexPath()).size > 0;
    } catch {
      return false;
    }
  }

  /** Entradas do índice (vazio quando ausente ou inválido). */
  entries(): KnowledgeEntry[] {
    try {
      const raw = fs.readFileSync(this.indexPath(), 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isEntry);
    } catch {
      return [];
    }
  }

  /**
   * Bloco `# Mapa direcional` para o objetivo/arquivos da task.
   * `''` quando não há knowledge ou nada casa — nunca quebra a etapa.
   */
  blockFor(objetivo: string, arquivos: string[] = []): string {
    if (!this.available()) return '';

    const termos = tokenizar(objetivo);
    const escolhidos = this.entries()
      .map((entrada) => ({ entrada, score: pontuar(entrada, termos, arquivos) }))
      .filter((e) => e.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, this.maxEntries);

    if (escolhidos.length === 0) return '';

    const linhas: string[] = [
      '# Mapa direcional (USE ANTES de ler arquivo)',
      'O fluxo abaixo já foi mapeado. Abra SÓ os arquivos citados; leitura em massa é o último recurso.',
    ];

    let tokens = linhas.join('\n').length / 4;

    for (const { entrada } of escolhidos) {
      // Reserva para o cabeçalho `## <area>` e a chave de linha: sem isso o
      // clip consome o orçamento inteiro e o bloco nunca entra (break).
      const cabecalho = `\n## ${entrada.area}\n`.length / 4;
      const disponivel = Math.floor(this.maxTokens - tokens - cabecalho - 4);
      if (disponivel <= 0) break;

      const detalhe = this.readDetail(entrada.arquivo);
      const corpo = detalhe
        ? clipByTokens(detalhe, disponivel)
        : entrada.arquivos.slice(0, 8).map((a) => `- \`${a}\``).join('\n');
      const bloco = ['', `## ${entrada.area}`, corpo].join('\n');

      const custo = bloco.length / 4;
      if (tokens + custo > this.maxTokens) break;

      linhas.push(bloco);
      tokens += custo;
    }

    return linhas.length > 2 ? linhas.join('\n') : '';
  }

  private indexPath(): string {
    return path.join(this.dir, INDEX_FILE);
  }

  private readDetail(relativo: string): string {
    const fp = path.join(this.dir, relativo);
    try {
      return fs.readFileSync(fp, 'utf8').trim();
    } catch {
      return '';
    }
  }

  /** Caminho do dir de knowledge (para mensagens de CLI). */
  get dirPath(): string {
    return path.relative(this.root, this.dir);
  }
}

function isEntry(v: unknown): v is KnowledgeEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.area === 'string' &&
    Array.isArray(e.arquivos) &&
    Array.isArray(e.termos) &&
    typeof e.arquivo === 'string'
  );
}

/** Tokenização com a mesma regra do LessonRetriever (sem acento, min 4). */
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

function pontuar(entrada: KnowledgeEntry, termos: Set<string>, arquivos: string[]): number {
  let score = 0;

  // Arquivo da task está num arquivo-âncora do fluxo: sinal mais forte.
  const arquivoEmComum = entrada.arquivos.some((a) =>
    arquivos.some((alvo) => alvo.endsWith(a) || a.endsWith(alvo)),
  );
  if (arquivoEmComum) score += 5;

  // Termo de domínio do fluxo aparece no objetivo (peso alto).
  const termosArea = entrada.termos.map((t) => t.toLowerCase());
  let termosBatem = 0;
  for (const termo of termos) {
    if (termosArea.some((t) => t.includes(termo) || termo.includes(t))) {
      termosBatem += 1;
      score += 3;
    }
  }

  // Sobreposição de vocabulário com o nome da área (ex.: "views:itineraries/updates").
  const vocabulario = tokenizar(entrada.area.replace(/[/:_-]+/g, ' '));
  let comuns = 0;
  for (const termo of termos) if (vocabulario.has(termo)) comuns += 1;
  score += Math.min(comuns, 3);

  // Sem arquivo em comum: aceita se o objetivo cita o DOMÍNIO do fluxo
  // (termo de área ou 2 termos de vocabulário). Senão qualquer palavra
  // solta puxaria um fluxo irrelevante — o "ruído" que o check vigia.
  if (!arquivoEmComum && termosBatem === 0 && comuns < 2) return 0;

  return score;
}

/** Clip por orçamento de tokens (~4 chars/token), corte em linha inteira. */
export function clipByTokens(texto: string, budgetTokens: number): string {
  const maxChars = Math.max(400, budgetTokens * 4);
  if (texto.length <= maxChars) return texto;
  const cut = texto.slice(0, maxChars);
  const lastNewline = cut.lastIndexOf('\n');
  const body = lastNewline > 0 ? cut.slice(0, lastNewline) : cut;
  return `${body}\n[clip: orçamento de ${budgetTokens} tokens]`;
}
