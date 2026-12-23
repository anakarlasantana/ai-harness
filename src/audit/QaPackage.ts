import fs from 'node:fs';
import path from 'node:path';
import type { MatrixReport } from './EvidenceMatrix.js';
import type { ParsedPlan } from './TestPlanParser.js';
import { summarizePathCoverage, type PathCoverageReport } from './PathCoverage.js';
import {
  completenessFor,
  renderPendencias,
  renderReauditoria,
  type RoundsState,
} from './PackageRounds.js';

/**
 * QaPackage — monta o pacote de QA no molde do time.
 *
 * FUNDAMENTO (ADR 0001): o pacote de uma HU real (`pacote-qa-59076/`) foi
 * montado à mão — `documentos/`, `prints/` numerados e um HTML único com as
 * imagens embutidas. Bom resultado, custo de mão de obra por HU. Aqui as mesmas
 * peças são derivadas de artefatos que a auditoria **já gravou**.
 *
 * CUSTO: zero crédito de modelo. Só lê arquivos e escreve texto/base64.
 *
 * REGRA DURA (a mesma do laudo): o pacote não inventa resultado. Documento que
 * não existe entra como lacuna declarada, nunca como seção vazia silenciosa.
 */

export interface PackageLayout {
  /** Pasta de saída já resolvida. */
  dir: string;
  prints: string;
  documents: string;
  html: string;
  readme: string;
}

export interface PackageInput {
  id: string;
  title?: string;
  root: string;
  auditDir: string;
  layout: PackageLayout;
  /** Pasta com as capturas (`visual.dir` da auditoria). */
  evidenceDir: string;
  plan: ParsedPlan | null;
  planFile: string | null;
  pathCoverage?: PathCoverageReport;
  matrix: MatrixReport;
  embedImages: boolean;
  readme: boolean;
  /** Rodada corrente desta auditoria (default 1). */
  round?: number;
  /** Documentos vivos de rodada (`pendencias.md`, `reauditoria.md`). */
  roundsState?: RoundsState;
  /** `consumo.md` opcional (custo medido). */
  costLines?: string[];
}

export interface PackageResult {
  dir: string;
  html: string;
  readme: string | null;
  prints: string[];
  documents: string[];
  /** O que faltou e por isso não virou documento. */
  missing: string[];
}

/** Documentos esperados, na ordem do pacote do time. */
const DOCUMENTS: { arquivo: string; origem: string; destino: string }[] = [
  { arquivo: 'plano-testes.md', origem: 'plano de testes', destino: 'plano-de-testes.md' },
  { arquivo: 'laudo.md', origem: 'laudo da auditoria', destino: 'laudo-rodada-1.md' },
  { arquivo: 'resumo-card.md', origem: 'resumo para o card', destino: 'rascunho-comentario-azure.md' },
  { arquivo: 'impacto.md', origem: 'mapa de impacto', destino: 'mapa-de-impacto.md' },
];

/** Extensões de imagem aceitas (o HTML embute como base64). */
const IMAGE = /\.(png|jpe?g|webp)$/i;

/** MIME a partir da extensão — sem dependência nova. */
function mime(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

/** Slug curto para o nome do print (`ct-012-lista-claro.png`). */
/**
 * Slug curto para o nome do print.
 *
 * O nome original muitas vezes já vem numerado (`01-lista-claro.png`) porque a
 * convenção do alvo usa `{ct}`/`{seq}`. Sem remover o prefixo numérico, o
 * arquivo sai como `01-01-lista-claro.png` — feio, e pior: dois prints
 * diferentes podem colidir ao ordenar por string.
 */
export function printName(index: number, original: string): string {
  const base = original
    .replace(IMAGE, '')
    .replace(/^\d+[-_]/, '')
    .replace(/[^a-z0-9-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 60);
  return `${String(index).padStart(2, '0')}-${base}${path.extname(original).toLowerCase()}`;
}

/** Escapa texto para HTML (o conteúdo vem de arquivos, nunca é confiável). */
export function esc(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Converte uma tabela markdown em `<table>` (título de print, resultado por CT). */
export function markdownTableToHtml(md: string): string {
  const linhas = md.split('\n').filter((l) => l.trim().startsWith('|'));
  if (linhas.length === 0) return '';

  const celulas = (l: string): string[] =>
    l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

  const corpo = linhas.filter((l) => !/^\|[\s:|-]+\|?$/.test(l.trim()));
  if (corpo.length === 0) return '';

  const [cab, ...resto] = corpo;
  const th = (celulas(cab ?? '') as string[]).map((c) => `<th>${esc(c)}</th>`).join('');
  const trs = resto
    .map((l) => `<tr>${(celulas(l) as string[]).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('\n');

  return `<table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}

/** CSS do HTML — o mesmo esquema do pacote real (claro/escuro por media query). */
const CSS = `:root{--bg:#f4f6fb;--fg:#1d2433;--card:#fff;--mut:#667;--bd:#d9deea;--ok:#157f3b;--pri:#1f4e99}
@media(prefers-color-scheme:dark){:root{--bg:#12151c;--fg:#e6e9f2;--card:#1b2030;--mut:#9aa3b8;--bd:#2c3348;--ok:#4cc27a;--pri:#7fa7ee}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
header{background:var(--pri);color:#fff;padding:24px 32px}header h1{margin:0 0 6px;font-size:24px}header p{margin:2px 0;opacity:.92}
main{max-width:1280px;margin:0 auto;padding:24px 32px 64px}h2{margin:36px 0 12px;border-bottom:2px solid var(--bd);padding-bottom:6px}
.badge{display:inline-block;background:var(--ok);color:#fff;border-radius:6px;padding:2px 10px;font-weight:600}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--bd);border-radius:8px;overflow:hidden;margin:8px 0}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--bd);vertical-align:top}th{background:rgba(127,127,127,.12)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:16px}
.card{margin:0;background:var(--card);border:1px solid var(--bd);border-radius:8px;overflow:hidden}
.card img{width:100%;display:block;cursor:zoom-in;border-bottom:1px solid var(--bd)}.card figcaption{padding:10px 12px;font-size:14px}
small{color:var(--mut)}code{background:rgba(127,127,127,.18);padding:1px 5px;border-radius:4px}
#lb{display:none;position:fixed;inset:0;background:rgba(0,0,0,.9);z-index:9;align-items:center;justify-content:center;cursor:zoom-out}#lb img{max-width:96vw;max-height:96vh}`;

const JS = `document.querySelectorAll('.card img').forEach(function(img){
  img.addEventListener('click',function(){
    var lb=document.getElementById('lb');
    var alvo=lb.querySelector('img');
    alvo.src=img.src;lb.style.display='flex';
  });
});
document.getElementById('lb').addEventListener('click',function(){this.style.display='none';});`;

/** Ler arquivo ou devolver null (documento ausente é lacuna, não erro). */
function readOrNull(arquivo: string): string | null {
  try {
    return fs.readFileSync(arquivo, 'utf8');
  } catch {
    return null;
  }
}

/** Copia os documentos que existem e devolve o que faltou. */
function copiarDocumentos(
  input: PackageInput,
  docsDir: string,
): { copiados: string[]; faltando: string[] } {
  const copiados: string[] = [];
  const faltando: string[] = [];
  const rodada = input.round ?? 1;

  // O plano pode vir da spec (fonte única); nesse caso usa o arquivo real.
  const origens: Record<string, string> = {};
  if (input.planFile && fs.existsSync(input.planFile)) origens['plano-testes.md'] = input.planFile;

  for (const doc of DOCUMENTS) {
    const origem = origens[doc.arquivo] ?? path.join(input.auditDir, doc.arquivo);
    const conteudo = readOrNull(origem);

    if (conteudo === null) {
      faltando.push(`${doc.origem} (${path.relative(input.root, origem)})`);
      continue;
    }

    // O laudo é POR RODADA: `laudo-rodada-1.md`, `laudo-rodada-2.md`… Rodada
    // nova sobrescrevendo a anterior apagaria a prova do que já foi corrigido.
    const destino =
      doc.arquivo === 'laudo.md' ? `laudo-rodada-${rodada}.md` : doc.destino;

    fs.writeFileSync(path.join(docsDir, destino), conteudo, 'utf8');
    copiados.push(destino);
  }

  // ── Documentos vivos (rodada) ─────────────────────────────────────────────
  if (input.roundsState) {
    fs.writeFileSync(path.join(docsDir, 'pendencias.md'), renderPendencias(input.roundsState), 'utf8');
    copiados.push('pendencias.md');

    fs.writeFileSync(path.join(docsDir, 'reauditoria.md'), renderReauditoria(input.roundsState), 'utf8');
    copiados.push('reauditoria.md');
  }

  if (input.costLines && input.costLines.length > 0) {
    fs.writeFileSync(
      path.join(docsDir, 'consumo.md'),
      ['# Consumo', '', ...input.costLines, ''].join('\n'),
      'utf8',
    );
    copiados.push('consumo.md');
  }

  return { copiados, faltando };
}

/** Copia as capturas numeradas na ordem do HTML. */
function copiarPrints(input: PackageInput, printsDir: string): string[] {
  if (!fs.existsSync(input.evidenceDir)) return [];

  const imagens = fs
    .readdirSync(input.evidenceDir, { withFileTypes: true })
    .filter((e) => e.isFile() && IMAGE.test(e.name))
    .map((e) => e.name)
    .sort();

  return imagens.map((nome, i) => {
    const destino = printName(i + 1, nome);
    fs.copyFileSync(path.join(input.evidenceDir, nome), path.join(printsDir, destino));
    return destino;
  });
}

/** Imagem em base64 para o HTML de arquivo único (o molde do pacote real). */
function dataUri(arquivo: string, embed: boolean): string {
  if (!embed) return path.basename(arquivo);
  const bytes = fs.readFileSync(arquivo);
  return `data:${mime(arquivo)};base64,${bytes.toString('base64')}`;
}

/** Tabela "resultado por critério" a partir do plano e da matriz. */
function secaoResultado(input: PackageInput): string {
  if (!input.plan) return '<p><small>Plano de testes ausente: não há resultado por critério para publicar.</small></p>';

  const linhas = [
    '| Caso | Caminho | Requisito | Tipo |',
    '| :--- | :--- | :--- | :--- |',
    ...input.plan.cases.map(
      (c) => `| ${c.id} | ${c.path ?? 'n/d'} | ${c.requirements.join(', ') || 'n/d'} | ${c.rawType || c.type} |`,
    ),
  ];

  return markdownTableToHtml(linhas.join('\n'));
}

/** Bloco de prints com legenda (nome + dimensão quando o PNG é legível). */
function secaoPrints(printsDir: string, prints: string[], embed: boolean): string {
  if (prints.length === 0) {
    return '<p><small>Nenhuma captura em <code>evidencias/</code>. A matriz de evidência também está vazia.</small></p>';
  }

  const cards = prints
    .map((nome) => {
      const uri = dataUri(path.join(printsDir, nome), embed);
      return `<figure class="card"><img src="${uri}" alt="${esc(nome)}" loading="lazy"><figcaption><code>${esc(nome)}</code></figcaption></figure>`;
    })
    .join('\n');

  return `<div class="grid">\n${cards}\n</div>`;
}

/** Monta o HTML completo (arquivo único, imagens embutidas quando pedido). */
export function renderPackageHtml(input: PackageInput, printsDir: string, prints: string[], faltando: string[]): string {
  const titulo = input.title ? `Auditoria ${input.id}: ${input.title}` : `Auditoria ${input.id}`;
  const caminho = input.pathCoverage ? summarizePathCoverage(input.pathCoverage) : 'plano sem coluna de caminho';

  const resumo = [
    `**Caminho:** ${caminho}`,
    `**Evidência:** ${input.matrix.totalCaptures} captura(s), ${input.matrix.inspected} descrita(s) em \`inspecao.md\``,
    `**Plano:** ${input.plan ? `${input.plan.cases.length} caso(s)` : 'ausente'}`,
  ];

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Evidências ${esc(input.id)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body>
<header><h1>${esc(titulo)}</h1>
<p>${resumo.map((l) => esc(l.replace(/\*\*/g, ''))).join(' · ')}</p>
<p>Gerado por <code>ai verify audit ${esc(input.id)} --pacote</code> — sem crédito de modelo.</p></header>
<main>
<h2>Resultado por caso</h2>
${secaoResultado(input)}

<h2>Prints (${prints.length})</h2>
${secaoPrints(printsDir, prints, input.embedImages)}

<h2>Documentos que acompanham</h2>
${faltando.length > 0 ? `<p><small>Ausentes (não gerados nesta rodada): ${esc(faltando.join('; '))}</small></p>` : ''}
<ul>${DOCUMENTS.map((d) => `<li><code>${esc(input.layout.documents)}/${esc(d.destino)}</code> — ${esc(d.origem)}</li>`).join('')}</ul>

<h2>Ressalvas</h2>
<p><small>O pacote não dá veredito: a decisão e o portão estão no laudo. Captura presente não é prova de PASS — a prova é o resultado por caso em <code>resultado-ct.json</code>.</small></p>
</main>
<div id="lb"><img alt="zoom"></div>
<script>${JS}</script>
</body></html>`;
}

/** `LEIA-ME.md` do pacote (molde do 59076: resumo, por onde começar, pendências). */
export function renderPackageReadme(input: PackageInput, prints: string[], documentos: string[], faltando: string[]): string {
  const caminho = input.pathCoverage ? summarizePathCoverage(input.pathCoverage) : 'plano sem coluna de caminho';
  const linhas: string[] = [];

  linhas.push(`# Pacote de QA: ${input.id}${input.title ? ` (${input.title})` : ''}`);
  linhas.push('');
  linhas.push(`Gerado por \`ai verify audit ${input.id} --auditar\` (etapa de pacote) — sem crédito de modelo.`);
  linhas.push('');
  linhas.push('## Por onde começar');
  linhas.push(`1. Abra \`${input.layout.html}\` no navegador (arquivo único, com as imagens embutidas).`);
  linhas.push(`2. \`${input.layout.prints}/\`: os mesmos ${prints.length} prints em arquivos separados, numerados na ordem do HTML.`);
  linhas.push(`3. \`${input.layout.documents}/\`: laudo, plano de testes, mapa de impacto e rascunho de comentário.`);
  linhas.push('');
  linhas.push('## Resumo');
  if (input.roundsState) {
    const c = completenessFor(input.roundsState);
    linhas.push(`- **Completude: ${c.label}**${c.complete ? ' ✅' : ' — a auditoria não fechou'}`);
  }
  linhas.push(`- ${caminho}`);
  linhas.push(`- Plano: ${input.plan ? `${input.plan.cases.length} caso(s)` : 'ausente'}`);
  linhas.push(`- Evidência: ${input.matrix.totalCaptures} captura(s), ${input.matrix.inspected} descrita(s) em \`inspecao.md\``);
  linhas.push(`- Documentos copiados: ${documentos.length > 0 ? documentos.join(', ') : 'nenhum'}`);
  linhas.push('');

  if (faltando.length > 0) {
    linhas.push('## Pendências conhecidas (não geradas nesta rodada)');
    for (const f of faltando) linhas.push(`- ${f}`);
    linhas.push('');
  }

  if (input.matrix.gaps.length > 0) {
    linhas.push('## Lacunas da matriz de evidência');
    for (const g of input.matrix.gaps.slice(0, 20)) linhas.push(`- ${g.subject}: ${g.detail}`);
    linhas.push('');
  }

  linhas.push('## O que este pacote não faz');
  linhas.push('- Não dá veredito: a decisão e o portão estão no laudo.');
  linhas.push('- Captura presente não é prova de PASS; a prova é o resultado por caso em `resultado-ct.json`.');
  linhas.push('');

  return linhas.join('\n');
}

/** Monta o pacote completo em disco e devolve o que foi escrito. */
export function buildQaPackage(input: PackageInput): PackageResult {
  const { layout } = input;
  fs.mkdirSync(layout.dir, { recursive: true });
  fs.mkdirSync(layout.prints, { recursive: true });
  fs.mkdirSync(layout.documents, { recursive: true });

  const { copiados, faltando } = copiarDocumentos(input, layout.documents);
  const prints = copiarPrints(input, layout.prints);

  const html = renderPackageHtml(input, layout.prints, prints, faltando);
  fs.writeFileSync(layout.html, html, 'utf8');

  let readme: string | null = null;
  if (input.readme) {
    fs.writeFileSync(layout.readme, renderPackageReadme(input, prints, copiados, faltando), 'utf8');
    readme = layout.readme;
  }

  return { dir: layout.dir, html: layout.html, readme, prints, documents: copiados, missing: faltando };
}


export type PackageStateKind = 'ok' | 'missing' | 'stale';

export interface PackageState {
  state: PackageStateKind;
  detail: string;
}

/**
 * O pacote existe e está em dia com as evidências?
 *
 * "Em dia" = o HTML é mais novo que cada fonte (`resultado-ct.json`, plano, achados).
 * O laudo fica de fora de propósito: ele é regravado a cada `--laudo`, e usá-lo como
 * referência faria o pacote ficar velho a cada regeneração (ciclo sem fim). A cópia
 * do laudo dentro do pacote é renovada por quem grava o laudo.
 */
export function evaluatePackageState(htmlFile: string, sources: string[]): PackageState {
  if (!fs.existsSync(htmlFile)) {
    return { state: 'missing', detail: `pacote não gerado (${path.basename(htmlFile)} não existe); rode \`ai verify audit <ID> --pacote\`` };
  }

  const gerado = fs.statSync(htmlFile).mtimeMs;
  const maisNovas = sources.filter((f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > gerado).map((f) => path.basename(f));

  if (maisNovas.length > 0) {
    return { state: 'stale', detail: `pacote anterior a ${maisNovas.join(', ')}; rode \`ai verify audit <ID> --pacote\`` };
  }

  return { state: 'ok', detail: 'pacote em dia' };
}
