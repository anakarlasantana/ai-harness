import fs from 'node:fs';
import path from 'node:path';
import { log } from '../core/logger.js';
import type { KnowledgeConfig, KnowledgeEntry } from './KnowledgeRouter.js';
import { harnessSpecDir } from '../spec/SpecPaths.js';

/**
 * KnowledgeBuilder — gera o `knowledge/` do alvo a partir do grafo (AST) e
 * das pastas. **Zero crédito de modelo**: lê o `graph.json` e deriva fluxos
 * por convenção de pasta + arestas de importação/call.
 *
 * Fonte do grafo: o alvo declara em `.harness/context.json → graphify`
 * (`graphFile` e `scope` por repo). Nada aqui conhece nome de produto.
 *
 * Saída (sob `knowledge.dir`, ex.: `.harness/knowledge/`):
 *   index.json        → entradas (área, arquivos-âncora, termos, arquivo)
 *   flows/<area>.md   → entrada → camadas → arquivos-âncora → testes
 *   hotspots.md       → arquivos que mais quebram (lições + grafo)
 *
 * O builder é tolerante: sem grafo, devolve vazio e reporta; o harness segue.
 */

export interface GraphNode {
  id: string;
  label?: string;
  source_file?: string;
  source_location?: string;
  file_type?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation?: string;
  source_file?: string;
  source_location?: string;
}

export interface GraphJson {
  nodes?: GraphNode[];
  links?: GraphEdge[];
  edges?: GraphEdge[];
}

export interface BuildKnowledgeOptions {
  /** Raiz do workspace (onde vive `.harness/`). */
  cwd: string;
  /** Config declarada pelo alvo. */
  config?: KnowledgeConfig;
  /** Arquivo(s) de grafo a ler (default: `config.graphFile` / `config.scope`). */
  graphFiles?: string[];
  /** Emite no disco? Sem `emit`, só devolve o plano (dry). */
  emit?: boolean;
}

export interface BuiltKnowledge {
  entries: KnowledgeEntry[];
  files: { path: string; content: string }[];
  stats: { nodes: number; edges: number; flows: number; sources: string[] };
  warnings: string[];
}

/** Pasta que vira "fluxo" quando o alvo não declara `flowGlobs`. */
const DEFAULT_FLOW_GLOBS = [
  'src/domain/*',
  'src/views/*/*',
  'src/views/*/*/*',
  'src/infra/http/*/*',
  'src/pages/*',
];

const TEST_FILE = /\.(spec|test|e2e-spec)\.(ts|tsx|js|vue)$/;
const IGNORE_SOURCE = /^(\.kiro|docs|node_modules|dist|\.harness|qa-harness|graphify)/;

export class KnowledgeBuilder {
  build(opts: BuildKnowledgeOptions): BuiltKnowledge {
    const warnings: string[] = [];
    const graphs = resolveGraphFiles(opts, warnings);

    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    const sources: string[] = [];

    for (const fp of graphs) {
      try {
        const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as GraphJson;
        nodes.push(...(raw.nodes ?? []));
        edges.push(...(raw.links ?? raw.edges ?? []));
        sources.push(fp);
      } catch (err) {
        warnings.push(`grafo ilegível (${fp}): ${(err as Error).message}`);
      }
    }

    if (nodes.length === 0) {
      warnings.push('nenhum nó encontrado — knowledge não gerado (grafo ausente ou vazio)');
      return { entries: [], files: [], stats: { nodes: 0, edges: 0, flows: 0, sources }, warnings };
    }

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const flowGlobs = opts.config?.flowGlobs?.length ? opts.config.flowGlobs : DEFAULT_FLOW_GLOBS;
    const files = new Map<string, string>();
    const entries: KnowledgeEntry[] = [];

    // Vocabulário PT do produto → fluxo, derivado de specs e lições existentes
    // (é o que liga "capacidade em curso" ao `domain:capacity` sem tradutor).
    const vocabulario = coletarVocabulario(opts.cwd);

    for (const flow of groupFlows(nodes, flowGlobs)) {
      const area = flow.area;
      const arquivos = flow.sources.slice(0, 25);
      const termos = [...new Set([...derivarTermos(area, arquivos), ...vocabularioDe(flow.sources, vocabulario)])];
      const conteudo = renderFlow(area, flow, byId, edges);
      const slug = area.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      const arquivo = `flows/${slug}.md`;

      files.set(arquivo, conteudo);
      entries.push({ area, arquivos, termos, arquivo });
    }

    entries.sort((a, b) => a.area.localeCompare(b.area));

    const hotspots = renderHotspots(nodes, opts.cwd, warnings);
    if (hotspots) files.set('hotspots.md', hotspots);

    files.set('index.json', JSON.stringify(entries, null, 2));

    if (opts.emit) {
      const dir = path.join(opts.cwd, opts.config?.dir ?? '.harness/knowledge');
      for (const [rel, content] of files) {
        const fp = path.join(dir, rel);
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, content, 'utf8');
      }
      log.debug(`KnowledgeBuilder: ${files.size} arquivo(s) em ${dir}`);
    }

    return {
      entries,
      files: [...files].map(([p, content]) => ({ path: p, content })),
      stats: { nodes: nodes.length, edges: edges.length, flows: entries.length, sources },
      warnings,
    };
  }
}

/** Resolve os arquivos de grafo: explícito > scope do alvo > graphFile. */
function resolveGraphFiles(opts: BuildKnowledgeOptions, warnings: string[]): string[] {
  if (opts.graphFiles?.length) return opts.graphFiles;

  const out: string[] = [];
  for (const rel of Object.values(opts.config?.scope ?? {})) out.push(abs(opts.cwd, rel));
  if (opts.config?.graphFile) out.push(abs(opts.cwd, opts.config.graphFile));

  const uniq = [...new Set(out)].filter((fp) => fs.existsSync(fp));
  if (uniq.length === 0) warnings.push('graphify: nenhum arquivo de grafo declarado/encontrado');
  return uniq;
}

function abs(cwd: string, rel: string): string {
  return path.isAbsolute(rel) ? rel : path.join(cwd, rel);
}

interface FlowGroup {
  area: string;
  files: Set<string>;
  sources: string[];
}

/** Agrupa os arquivos de código em "fluxos" pela convenção de pasta. */
function groupFlows(nodes: GraphNode[], globs: string[]): FlowGroup[] {
  const groups = new Map<string, FlowGroup>();

  for (const node of nodes) {
    const sf = node.source_file ?? '';
    if (!sf || IGNORE_SOURCE.test(sf)) continue;
    if (!/\.(ts|tsx|js|jsx|vue)$/.test(sf)) continue;

    const area = areaFor(sf, globs);
    if (!area) continue;

    let g = groups.get(area);
    if (!g) {
      g = { area, files: new Set(), sources: [] };
      groups.set(area, g);
    }
    g.files.add(sf);
  }

  return [...groups.values()].map((g) => ({
    area: g.area,
    files: g.files,
    sources: [...g.files].sort(),
  }));
}

/** `src/domain/area/...` → `domain:area`; `src/views/itineraries/updates/...` → `views:itineraries/updates`. */
export function areaFor(sourceFile: string, globs: string[]): string | null {
  const parts = sourceFile.split('/');

  // Convenção vertical slice (backend): src/domain/<dominio>/...
  // Só é área se `parts[2]` for diretório (não um arquivo solto `.ts`).
  if (parts[0] === 'src' && parts[1] === 'domain' && parts[2] && !/\.[a-z]+$/i.test(parts[2])) {
    return `domain:${parts[2]}`;
  }
  // Controllers HTTP: src/infra/http/<grupo>/controllers/<recurso>/...
  if (parts[0] === 'src' && parts[1] === 'infra' && parts[2] === 'http') {
    const ctrl = parts.indexOf('controllers');
    if (ctrl >= 0 && parts[ctrl + 1] && parts[ctrl + 2]) {
      return `http:${parts[ctrl + 1]}/${parts[ctrl + 2]}`;
    }
    return 'http:root';
  }
  // Frontend: src/views/<dominio>/<area>/...
  if (parts[0] === 'src' && parts[1] === 'views' && parts[2] && parts[3]) {
    return `views:${parts[2]}/${parts[3]}`;
  }
  if (parts[0] === 'src' && parts[1] === 'pages' && parts[2]) {
    return `pages:${parts[2]}`;
  }

  // Globs declarados pelo alvo (genérico, sem convenção fixa). O segmento que
  // o glob nomeia precisa ser um DIRETÓRIO (não um arquivo solto) — senão um
  // `src/domain/*.ts` viraria um "fluxo" de um arquivo só.
  for (const glob of globs) {
    if (!matchesGlob(sourceFile, glob)) continue;
    const segs = glob.split('/');
    const alvo = parts[segs.length - 1] ?? '';
    if (/\.[a-z]+$/i.test(alvo)) continue;
    return `glob:${parts.slice(0, segs.length).join('/')}`;
  }

  return null;
}

/** Matching simples de glob com `*` por segmento. */
export function matchesGlob(rel: string, glob: string): boolean {
  const r = rel.split('/');
  const g = glob.split('/');
  if (r.length < g.length) return false;
  return g.every((seg, i) => seg === '*' || seg === r[i]);
}

/** Termos de domínio que disparam o fluxo (do nome da área e dos arquivos). */
function derivarTermos(area: string, arquivos: string[]): string[] {
  const base = area.split(':').pop() ?? area;
  const termos = new Set<string>();

  for (const parte of base.split(/[/\-_]+/)) {
    if (parte.length >= 4) termos.add(parte.toLowerCase());
  }
  for (const arq of arquivos) {
    const nome = path.basename(arq).replace(/\.[^.]+$/, '');
    for (const parte of nome.split(/[./\-_]+/)) {
      if (parte.length >= 5) termos.add(parte.toLowerCase());
    }
  }
  return [...termos].slice(0, 30);
}

interface VocabularioItem {
  termos: string[];
  arquivos: string[];
}

/**
 * Vocabulário PT que já existe no alvo: títulos de specs e sintomas de lições,
 * cada um com os arquivos que cita. É o único "tradutor" determinístico de
 * termo de produto → fluxo (não há LLM aqui).
 */
function coletarVocabulario(cwd: string): VocabularioItem[] {
  const itens: VocabularioItem[] = [];

  // Specs: <specDir>/<id-slug>/requisito.md → `titulo:` + arquivos citados.
  const specsDir = harnessSpecDir(cwd);
  try {
    for (const d of fs.readdirSync(specsDir)) {
      const req = path.join(specsDir, d, 'requisito.md');
      if (!fs.existsSync(req)) continue;
      const texto = fs.readFileSync(req, 'utf8');
      const titulo = /^titulo:\s*["']?(.+?)["']?\s*$/m.exec(texto)?.[1] ?? '';
      const arquivos = extrairArquivos(texto);
      const termos = tokenizarTermos(`${titulo} ${d}`);
      if (termos.length) itens.push({ termos, arquivos });
    }
  } catch {
    // sem specs: segue só com o vocabulário do código
  }

  // Lições: .harness/memory/lessons/LES-*.md → sintoma + arquivos.
  const lessonsDir = path.join(cwd, '.harness', 'memory', 'lessons');
  try {
    for (const f of fs.readdirSync(lessonsDir).filter((x) => /^LES-.*\.md$/.test(x))) {
      const texto = fs.readFileSync(path.join(lessonsDir, f), 'utf8');
      const sintoma = /^sintoma:\s*["']?(.+?)["']?\s*$/m.exec(texto)?.[1] ?? '';
      const arquivos = extrairArquivos(texto);
      const termos = tokenizarTermos(sintoma);
      if (termos.length) itens.push({ termos, arquivos });
    }
  } catch {
    // sem lições: ok
  }

  return itens;
}

/** Termos (min 4, sem acento) de um texto livre pt-BR. */
function tokenizarTermos(texto: string): string[] {
  return [
    ...new Set(
      texto
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4),
    ),
  ].slice(0, 20);
}

/** Arquivos `src/...` citados num texto (independe do repo). */
function extrairArquivos(texto: string): string[] {
  return [...new Set(texto.match(/[\w./-]+src\/[\w./-]+\.(?:ts|tsx|vue|js)/g) ?? [])];
}

/** Termos do vocabulário cujos arquivos pertencem a este fluxo. */
function vocabularioDe(arquivos: string[], vocabulario: VocabularioItem[]): string[] {
  const out = new Set<string>();
  const doFluxo = new Set(arquivos);

  for (const item of vocabulario) {
    const toca = item.arquivos.some((a) => {
      const rel = a.includes('src/') ? a.slice(a.indexOf('src/')) : a;
      return doFluxo.has(rel) || arquivos.some((f) => f.endsWith(rel) || rel.endsWith(f));
    });
    if (toca) for (const t of item.termos) out.add(t);
  }

  return [...out];
}

/** Monta o markdown do fluxo: entrada → camadas → arquivos-âncora → testes. */
function renderFlow(
  area: string,
  flow: FlowGroup,
  byId: Map<string, GraphNode>,
  edges: GraphEdge[],
): string {
  const linhas: string[] = [
    `# ${area}`,
    '',
    '> Gerado por `ai ops knowledge build` (0 crédito). Não edite à mão: regenere.',
    '',
  ];

  const arquivos = flow.sources;
  const testes = arquivos.filter((a) => TEST_FILE.test(a));
  const prod = arquivos.filter((a) => !TEST_FILE.test(a));

  const entradas = prod.filter((a) => /\.controller\.(ts|js)$/.test(a) || /\.vue$/.test(a));
  const useCases = prod.filter((a) => /\/use-cases?\//.test(a) || /use-case/i.test(a));
  const repos = prod.filter((a) => /repository|prisma|store/i.test(a));
  const ruido = (a: string) => /\/constants\//.test(a) || /\/errors\//.test(a) || /\.types?\./.test(a);
  const outros = prod.filter(
    (a) => !entradas.includes(a) && !useCases.includes(a) && !repos.includes(a) && !ruido(a),
  );

  // Âncoras priorizadas: entrada → use-case → repo → demais (sem constants/errors).
  const ancoras = [...entradas, ...useCases, ...repos, ...outros].slice(0, 15);

  linhas.push('## Entrada');
  linhas.push(
    entradas.length
      ? entradas.slice(0, 8).map((a) => `- \`${a}\``).join('\n')
      : '_sem controller/componente identificado no fluxo_',
  );
  linhas.push('');

  linhas.push('## Fluxo (camadas)');
  if (useCases.length) linhas.push('use-cases: ' + useCases.slice(0, 8).map((a) => `\`${a}\``).join(', '));
  if (repos.length) linhas.push('repositórios/estado: ' + repos.slice(0, 8).map((a) => `\`${a}\``).join(', '));
  if (outros.length) linhas.push('demais: ' + outros.slice(0, 8).map((a) => `\`${a}\``).join(', '));
  linhas.push('');

  // Quem consome os arquivos-chave: aresta aponta PARA um arquivo do fluxo
  // (target), de modo que o consumidor pode estar em outra área (controller).
  const chave = new Set([
    ...useCases.slice(0, 6),
    ...repos.slice(0, 4),
    ...entradas.slice(0, 2),
  ]);
  const idsChave = new Set(
    [...byId.values()].filter((n) => chave.has(n.source_file ?? '')).map((n) => n.id),
  );
  const consumidores = edges
    .filter(
      (e) =>
        idsChave.has(e.target) &&
        (e.relation === 'imports' || e.relation === 'imports_from' || e.relation === 'calls' || e.relation === 'references'),
    )
    .map((e) => byId.get(e.source)?.source_file ?? e.source_file ?? '')
    .filter((f) => f && !TEST_FILE.test(f));

  if (consumidores.length) {
    const uniq = [...new Set(consumidores)].slice(0, 10);
    linhas.push('## Quem consome');
    for (const c of uniq) linhas.push(`- \`${c}\``);
    linhas.push('');
  }

  linhas.push('## Arquivos-âncora');
  for (const a of ancoras) linhas.push(`- \`${a}\``);
  linhas.push('');

  linhas.push('## Testes');
  linhas.push(
    testes.length
      ? testes.slice(0, 6).map((a) => `- \`${a}\``).join('\n')
      : '_nenhum teste achado no fluxo_',
  );
  linhas.push('');

  return linhas.join('\n');
}

/** Hotspots: arquivos que mais quebram (lições) + arquivos citados no grafo. */
function renderHotspots(nodes: GraphNode[], cwd: string, warnings: string[]): string {
  const linhas: string[] = [
    '# Hotspots',
    '',
    '> Arquivos que mais quebram (lições) e nós do grafo. Regenerar com `ai ops knowledge build`.',
    '',
  ];

  const lessonsDir = path.join(cwd, '.harness', 'memory', 'lessons');
  const contagem = new Map<string, number>();
  try {
    for (const f of fs.readdirSync(lessonsDir).filter((x) => /^LES-.*\.md$/.test(x))) {
      const texto = fs.readFileSync(path.join(lessonsDir, f), 'utf8');
      for (const m of texto.matchAll(/arquivos:\s*\n((?:\s+-.*\n?)+)/g)) {
        for (const linha of (m[1] ?? '').split('\n')) {
          const arq = linha.replace(/^\s*-\s*/, '').trim().replace(/^['"\s]+|['"\s]+$/g, '');
          if (arq) contagem.set(arq, (contagem.get(arq) ?? 0) + 1);
        }
      }
    }
  } catch {
    warnings.push('hotspots: sem diretório de lições (ok se ainda não há lições)');
  }

  if (contagem.size > 0) {
    linhas.push('## Já quebrou (lições)');
    for (const [arq, n] of [...contagem].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
      linhas.push(`- \`${arq}\` — ${n} lição(ões)`);
    }
    linhas.push('');
  }

  const citados = new Set(
    nodes.map((n) => n.source_file ?? '').filter((s) => s && /\.(ts|tsx|vue)$/.test(s)),
  );
  if (citados.size > 0) {
    linhas.push('## Nós no grafo');
    linhas.push(`- ${citados.size} arquivo(s) de código mapeados`);
    linhas.push('');
  }

  return contagem.size > 0 || citados.size > 0 ? linhas.join('\n') : '';
}
