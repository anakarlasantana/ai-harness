import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { log } from '../core/logger.js';

/**
 * KnownBaseline — o que já se sabe sobre a BASE e NÃO precisa ser revalidado.
 *
 * PROBLEMA MEDIDO (HU 71356): a implementação revalidou, do zero, 19 testes do
 * frontend que falham na sprint, 834 erros de `vue-tsc`, 2 arquivos de e2e e 1
 * médio do Snyk — todos pré-existentes. Cada sessão redescobre isso e a
 * conclusão é sempre a mesma: "não é do diff". ~98 créditos gastos no loop.
 *
 * POR QUE NÃO É LIÇÃO (`LessonStore`): lição é defeito com prevenção executável
 * (teste, lint, guard, tipo). "834 erros do vue-tsc na base" não é defeito a
 * impedir — é condição do ambiente/base a NÃO re-descobrir. Misturar as duas
 * faria o `lessons improve` cobrar um check que não existe.
 *
 * ANTI-WAIVER: toda entrada tem `expira_em` (obrigatório). Sem prazo, um erro
 * real escondido por trás do KB ficaria invisível para sempre. Ao expirar, o
 * harness avisa UMA vez e revalida — em vez de o agente redescobrir sozinho.
 *
 * O `match` é uma assinatura da saída (texto ou regex). A entrada só vale se:
 *   1) não expirou;
 *   2) o `match` aparece na saída do comando;
 *   3) o diff atual NÃO toca os arquivos dela (`arquivos`) — se tocar, deixa de
 *      ser pré-existente e volta a ser achado normal.
 */

export const BASELINE_TOOLS = ['test', 'typecheck', 'lint', 'e2e', 'snyk', 'build'] as const;
export type BaselineTool = (typeof BASELINE_TOOLS)[number];

export const KnownBaselineSchema = z.object({
  id: z.string().min(1),
  repo: z.string().min(1),
  ferramenta: z.enum(BASELINE_TOOLS),
  /** Assinatura na saída do comando (subcadeia ou `/regex/flags`). */
  match: z.string().min(1),
  /** De onde vem: `sprint-2026-019`, `develop`, `ambiente`. */
  escopo: z.string().min(1),
  desde: z.string(),
  verificado_em: z.string(),
  /** `YYYY-MM-DD` — obrigatório. Sem prazo o KB viraria waiver eterno. */
  expira_em: z.string(),
  /** `arquivo:linha` ou caminho do laudo que prova a condição. */
  prova: z.string().min(1),
  /** Arquivos envolvidos: se o diff tocar um deles, o KB não vale na rodada. */
  arquivos: z.array(z.string()).default([]),
  /** O que a condição bloqueia, em uma linha (vai no bloco do prompt). */
  impacto: z.string().optional(),
  /** `aposentada` = consolidada pelo `memory gc` (expirada e não reapareceu). */
  estado: z.enum(['ativa', 'aposentada']).default('ativa'),
});

export type KnownBaselineFront = z.infer<typeof KnownBaselineSchema>;

export interface KnownBaselineEntry {
  path: string;
  front: KnownBaselineFront;
  body: string;
}

/** `YYYY-MM-DD` de hoje (UTC), comparável lexicograficamente. */
function hoje(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Chave de deduplicação: mesmo repo + ferramenta + match = mesma condição. */
export function baselineKey(front: Pick<KnownBaselineFront, 'repo' | 'ferramenta' | 'match'>): string {
  const m = front.match.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${front.repo}::${front.ferramenta}::${m}`;
}

export function baselineId(repo: string, ferramenta: string, match: string, ano: number): string {
  const slug = `${ferramenta}-${match}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 6)
    .join('-');
  return `KB-${ano}-${repo.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${slug}`;
}

/** Está vencida? (`expira_em` no passado.) */
export function isExpired(front: Pick<KnownBaselineFront, 'expira_em'>, ref = hoje()): boolean {
  return front.expira_em < ref;
}

/** O `match` casa com a saída? Subcadeia literal, ou `/regex/flags` se vier entre barras. */
export function matchesOutput(front: Pick<KnownBaselineFront, 'match'>, output: string): boolean {
  const m = front.match;
  if (m.startsWith('/') && m.length > 2) {
    // `/padrão/flags` — o último `/` separa as flags.
    const i = m.lastIndexOf('/');
    if (i > 0) {
      try {
        return new RegExp(m.slice(1, i), m.slice(i + 1)).test(output);
      } catch {
        return false;
      }
    }
  }
  return output.includes(m);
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

export interface BaselineMatchResult {
  entrada: KnownBaselineFront;
  /** `true` quando o diff atual toca algum arquivo do KB — então não vale. */
  tocadoPeloDiff: boolean;
}

export class KnownBaselineFile {
  constructor(readonly filePath: string) {}

  read(): KnownBaselineEntry {
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
    if (!match?.[1]) throw new Error(`${this.filePath}: sem frontmatter YAML (delimitado por ---).`);

    const parsed = KnownBaselineSchema.safeParse(parseYaml(match[1]));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `${this.filePath}: frontmatter inválido (${issue?.path.join('.')}: ${issue?.message}).`,
      );
    }
    return { path: this.filePath, front: parsed.data, body: match[2] ?? '' };
  }

  write(front: KnownBaselineFront, body: string): void {
    const conteudo = `---\n${stringifyYaml(front, { lineWidth: 100 })}---\n${body}`;
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, conteudo, 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}

export interface KnownBaselineOptions {
  dir?: string;
  indexPath?: string;
}

export interface AddKnownBaselineInput {
  repo: string;
  ferramenta: BaselineTool;
  match: string;
  escopo: string;
  prova: string;
  expiraEm: string;
  arquivos?: string[];
  impacto?: string;
}

const DEFAULT_DIR = '.harness/memory/baseline';
const DEFAULT_INDEX = '.harness/memory/KNOWN-BASELINE.md';

export class KnownBaselineStore {
  private readonly root: string;
  private readonly dir: string;
  private readonly indexPath: string;

  constructor(cwd: string, options: KnownBaselineOptions = {}) {
    this.root = cwd;
    this.dir = path.join(cwd, options.dir ?? DEFAULT_DIR);
    this.indexPath = path.join(cwd, options.indexPath ?? DEFAULT_INDEX);
  }

  get indexFile(): string {
    return path.relative(this.root, this.indexPath);
  }

  /** Todas as entradas em disco (ordem alfabética de id). */
  all(): { file: KnownBaselineFile; front: KnownBaselineFront }[] {
    let arquivos: string[] = [];
    try {
      arquivos = fs.readdirSync(this.dir).filter((f) => /^KB-.*\.md$/.test(f)).sort();
    } catch {
      return [];
    }

    const out: { file: KnownBaselineFile; front: KnownBaselineFront }[] = [];
    for (const nome of arquivos) {
      const file = new KnownBaselineFile(path.join(this.dir, nome));
      try {
        out.push({ file, front: file.read().front });
      } catch (err) {
        log.warn(`KnownBaselineStore: ignorando ${nome} (${(err as Error).message})`);
      }
    }
    return out;
  }

  /** Entradas ainda válidas (não expiradas e não aposentadas). */
  active(ref = hoje()): { file: KnownBaselineFile; front: KnownBaselineFront }[] {
    return this.all().filter((l) => l.front.estado !== 'aposentada' && !isExpired(l.front, ref));
  }

  /** Entradas vencidas — o harness avisa uma vez e revalida. */
  expired(ref = hoje()): KnownBaselineFront[] {
    return this.all()
      .filter((l) => l.front.estado !== 'aposentada' && isExpired(l.front, ref))
      .map((l) => l.front);
  }

  /** Aposenta uma entrada (consolidação do `memory gc`). Mantém o arquivo. */
  aposentar(id: string): void {
    const alvo = this.all().find((l) => l.front.id === id);
    if (!alvo) return;
    const body = alvo.file.read().body;
    alvo.front.estado = 'aposentada';
    alvo.file.write(alvo.front, body);
  }

  /**
   * Registra uma condição conhecida. Mesmo repo+ferramenta+match = mesma
   * entrada: atualiza `verificado_em`/`expira_em`/`prova` (revalidação) em vez
   * de duplicar.
   */
  add(input: AddKnownBaselineInput): { id: string; repetida: boolean } {
    // Recusa na entrada o que depois faria o frontmatter inválido (o `validate`
    // é o gate, mas gravar lixo e só descobrir na leitura seria pior).
    if (!input.prova.trim()) throw new Error('condição conhecida exige `prova` (arquivo:linha ou laudo)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiraEm)) {
      throw new Error(`expira_em inválido ("${input.expiraEm}") — use YYYY-MM-DD`);
    }

    fs.mkdirSync(this.dir, { recursive: true });

    const chave = baselineKey({ repo: input.repo, ferramenta: input.ferramenta, match: input.match });
    const existente = this.all().find((l) => baselineKey(l.front) === chave);

    if (existente) {
      const body = existente.file.read().body;
      existente.front.verificado_em = hoje();
      existente.front.expira_em = input.expiraEm;
      existente.front.prova = input.prova;
      existente.front.escopo = input.escopo;
      if (input.arquivos) existente.front.arquivos = input.arquivos;
      if (input.impacto) existente.front.impacto = input.impacto;
      // Re-verificado = reativa (sai de `aposentada`).
      existente.front.estado = 'ativa';
      existente.file.write(existente.front, body);
      this.rewriteIndex();
      return { id: existente.front.id, repetida: true };
    }

    const id = baselineId(input.repo, input.ferramenta, input.match, new Date().getFullYear());
    const front: KnownBaselineFront = {
      id,
      repo: input.repo,
      ferramenta: input.ferramenta,
      match: input.match,
      escopo: input.escopo,
      desde: hoje(),
      verificado_em: hoje(),
      expira_em: input.expiraEm,
      prova: input.prova,
      arquivos: input.arquivos ?? [],
      impacto: input.impacto,
      estado: 'ativa',
    };

    const corpo = [
      '',
      '## Condição',
      `${input.ferramenta} de \`${input.repo}\`: \`${input.match}\``,
      '',
      '## Prova',
      `- ${input.prova}`,
      '',
      '## Por que é da base',
      `- escopo: ${input.escopo} · verificado em ${front.verificado_em} · expira em ${input.expiraEm}`,
      ...(input.impacto ? [`- impacto: ${input.impacto}`] : []),
      '',
    ].join('\n');

    new KnownBaselineFile(path.join(this.dir, `${id}.md`)).write(front, corpo);
    this.rewriteIndex();
    return { id, repetida: false };
  }

  /**
   * Quais entradas ativas casam com a saída de um comando, para o repo/tool.
   * Uma entrada é descartada se o diff atual toca algum arquivo dela: aí deixa
   * de ser pré-existente.
   */
  match(
    repo: string,
    ferramenta: BaselineTool,
    output: string,
    diffFiles: string[] = [],
  ): BaselineMatchResult[] {
    const out: BaselineMatchResult[] = [];
    for (const { front } of this.active()) {
      if (front.repo !== repo) continue;
      if (front.ferramenta !== ferramenta) continue;
      if (!matchesOutput(front, output)) continue;
      const tocado = front.arquivos.some((a) =>
        diffFiles.some((d) => d === a || d.endsWith(a) || a.endsWith(d)),
      );
      out.push({ entrada: front, tocadoPeloDiff: tocado });
    }
    return out;
  }

  /** Quais entradas se aplicam a um objetivo (para o bloco do prompt). */
  relevant(repo: string | undefined, objetivo: string, max = 2): KnownBaselineFront[] {
    const termos = tokenizar(objetivo);
    const pontuadas: { front: KnownBaselineFront; score: number }[] = [];

    for (const { front } of this.active()) {
      let score = 0;
      // O repo vem dos arquivos alterados OU o nome dele aparece no objetivo.
      const repoNoObjetivo = objetivo.toLowerCase().includes(front.repo.toLowerCase());
      if (repo && front.repo !== repo) continue;
      if (repo && front.repo === repo) score += 5;
      if (!repo && repoNoObjetivo) score += 5;

      const vocabulario = tokenizar(`${front.ferramenta} ${front.escopo} ${front.impacto ?? ''} ${front.match}`);
      let comuns = 0;
      for (const t of termos) if (vocabulario.has(t)) comuns += 1;
      score += Math.min(comuns, 3);

      // Sem repo declarado e sem o nome no objetivo, só entra com termo em
      // comum (evita vazar a condição de um repo para toda task).
      if (!repo && !repoNoObjetivo && comuns === 0) continue;
      if (score > 0) pontuadas.push({ front, score });
    }

    return pontuadas.sort((a, b) => b.score - a.score).slice(0, max).map((p) => p.front);
  }

  /**
   * Bloco curto para o system prompt. `''` quando não há nada — silêncio é
   * melhor que ruído (o teto é baixo de propósito: context rot).
   */
  blockFor(repo: string | undefined, objetivo = '', maxTokens = 300): string {
    const itens = this.relevant(repo, objetivo);
    if (itens.length === 0) return '';

    const linhas: string[] = ['# Condições conhecidas da base (NÃO revalidar)'];
    let tokens = (linhas[0] ?? '').length / 4;

    for (const c of itens) {
      const linha =
        `- [${c.id}] ${c.repo} ${c.ferramenta}: \`${c.match}\` (${c.escopo}; expira ${c.expira_em})` +
        (c.impacto ? ` — ${c.impacto}` : '');
      const custo = linha.length / 4;
      if (tokens + custo > maxTokens) break;
      linhas.push(linha);
      tokens += custo;
    }

    return linhas.length > 1 ? linhas.join('\n') : '';
  }

  /** Validação de gate: entrada sem prova, sem prazo ou com data inválida reprova. */
  validate(): string[] {
    const problemas: string[] = [];
    for (const { front } of this.all()) {
      if (!front.prova.trim()) problemas.push(`${front.id}: sem prova`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(front.expira_em)) {
        problemas.push(`${front.id}: expira_em inválido ("${front.expira_em}")`);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(front.verificado_em)) {
        problemas.push(`${front.id}: verificado_em inválido ("${front.verificado_em}")`);
      }
    }
    return problemas;
  }

  /** Reescreve o índice legível (versionado no git). */
  rewriteIndex(): void {
    const entradas = this.all().map((l) => l.front);

    const linhas: string[] = [
      '# Condições conhecidas da base — workspace /IN',
      '',
      '> Gerado por `ai ops baseline`. **Versionado de propósito**: é conhecimento',
      '> do time. Entrada aqui diz: esta falha já existe na base e NÃO precisa ser',
      '> revalidada — até expirar. O detalhe fica em `baseline/` (fora do git).',
      '',
      `Total: ${entradas.length} · ativas: ${entradas.filter((e) => e.estado !== 'aposentada' && !isExpired(e)).length} · ` +
        `expiradas: ${entradas.filter((e) => e.estado !== 'aposentada' && isExpired(e)).length} · ` +
        `aposentadas: ${entradas.filter((e) => e.estado === 'aposentada').length}`,
      '',
      '| ID | Repo | Ferramenta | Assinatura | Escopo | Expira | Estado | Prova |',
      '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ];

    for (const e of entradas) {
      linhas.push(
        `| ${e.id} | ${e.repo} | ${e.ferramenta} | \`${e.match}\` | ${e.escopo} | ${e.expira_em} | ${e.estado} | ${e.prova} |`,
      );
    }

    if (entradas.length === 0) {
      linhas.push('| — | — | — | _(nenhuma condição registrada)_ | — | — | — |');
    }

    linhas.push('');

    fs.mkdirSync(path.dirname(this.indexPath), { recursive: true });
    fs.writeFileSync(this.indexPath, linhas.join('\n'), 'utf8');
  }
}

export function isBaselineTool(value: string): value is BaselineTool {
  return (BASELINE_TOOLS as readonly string[]).includes(value);
}
