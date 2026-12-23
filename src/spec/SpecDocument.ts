import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { listKiroSpecs, parseHeader, readKiroSpec, reposDaLinha, type KiroDemandType, type KiroSpecDocument } from './KiroSpec.js';
import { harnessSpecDir, harnessSpecDirRel, KIRO_SPEC_DIR } from './SpecPaths.js';

/**
 * Spec de uma feature: `spec/<ID>-<slug>/requisito.md`.
 *
 * O frontmatter é **flat** (chave: valor) de propósito — a aplicação lê o mesmo
 * arquivo com um parser de 10 linhas (`scripts/gen-rastreio.mjs`), sem depender
 * de YAML. O harness pode usar `yaml`, mas precisa gravar o mesmo formato.
 */
export type SpecState = 'skeleton' | 'em-revisao' | 'aprovado' | 'rejeitado' | 'entregue';

/** De onde a spec foi lida: pasta `spec/` do harness ou `.kiro/specs` do Kiro. */
export type SpecSource = 'harness' | 'kiro';


export interface SpecCriterion {
  id: string;
  texto: string;
  prova: string | null;
}

export interface SpecDocument {
  /** Pasta da spec (`spec/<ID>-<slug>`). */
  dir: string;
  /** Formato de origem — decide se escrita é permitida. */
  source: SpecSource;
  arquivo: string;
  front: Record<string, string>;
  corpo: string;
  criterios: SpecCriterion[];
  /** Hash do bloco de critérios — é o que a aprovação assina. */
  sha: string;
}


/**
 * Normalização do hash — **idêntica** à da aplicação
 * (`scripts/gen-rastreio.mjs`). Divergir aqui quebra a aprovação: o app
 * reprovaria o `aprovado_sha` que o harness gravou.
 */
export function criteriaSha(criterios: SpecCriterion[]): string {
  const normalizado = criterios.map((c) => `${c.id}|${c.texto}|${c.prova ?? '-'}`).join('\n');
  return createHash('sha256').update(normalizado).digest('hex');
}

/** Extrai `- **CA-n** — texto` + a linha seguinte `prova: \`...\``. */
export function parseCriteria(corpo: string): SpecCriterion[] {
  const lista: SpecCriterion[] = [];
  let atual: SpecCriterion | null = null;

  for (const linha of corpo.split('\n')) {
    const ca = /^- \*\*(CA-\d+)\*\*\s*[—–-]\s*(.+)$/.exec(linha);

    if (ca?.[1] && ca[2]) {
      atual = { id: ca[1], texto: ca[2].trim(), prova: null };
      lista.push(atual);
      continue;
    }

    const prova = /^\s+prova:\s*`([^`]+)`\s*$/.exec(linha);
    if (prova?.[1] && atual) atual.prova = prova[1].trim();
  }

  return lista;
}

export function readSpecDocument(pasta: string): SpecDocument {
  const arquivo = path.join(pasta, 'requisito.md');
  const texto = fs.readFileSync(arquivo, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(texto);

  if (!m?.[1]) {
    throw new Error(`${arquivo}: sem frontmatter YAML (delimitado por ---).`);
  }

  const bruto = (parseYaml(m[1]) ?? {}) as Record<string, unknown>;
  const front: Record<string, string> = {};

  for (const [chave, valor] of Object.entries(bruto)) {
    front[chave] = valor === null || valor === undefined ? '' : String(valor);
  }

  const corpo = m[2] ?? '';
  const criterios = parseCriteria(corpo);

  return { dir: pasta, source: 'harness', arquivo, front, corpo, criterios, sha: criteriaSha(criterios) };
}

/**
 * Lê uma spec do Kiro (`.kiro/specs/<slug>/requirements.md`) e a adapta ao
 * contrato do harness.
 *
 * Regras:
 * - o **texto** de cada critério é preservado (é o que o humano aprova);
 * - `front` é derivado do cabeçalho, não inventado;
 * - `source: 'kiro'` impede que `writeSpecDocument` sobrescreva o arquivo do Kiro.
 */
export function readKiroSpecDocument(pasta: string): SpecDocument {
  const kiro = readKiroSpec(pasta);

  const criterios: SpecCriterion[] = kiro.criterios.map((c) => ({
    id: c.id,
    texto: c.texto,
    prova: c.prova,
  }));

  const front: Record<string, string> = {
    id: kiro.header.workItemId ?? path.basename(pasta).split('-')[0] ?? '',
    tipo: kiro.header.demandType,
    titulo: kiro.header.title,
  };
  if (kiro.header.repos.length > 0) front.repos = kiro.header.repos.join(',');
  if (kiro.header.sprint) front.sprint = kiro.header.sprint;
  front.estado = front.estado ?? 'em-revisao';

  return {
    dir: pasta,
    source: 'kiro',
    arquivo: kiro.arquivo,
    front,
    corpo: kiro.corpo,
    criterios,
    sha: criteriaSha(criterios),
  };
}

/**
 * Abre uma spec pelo caminho: `.kiro/specs` (Kiro) tem precedência quando o
 * alvo declara `demands.specDir`, senão vale `spec/` do harness.
 */
export function openSpec(cwd: string, pasta: string): SpecDocument {
  if (fs.existsSync(path.join(pasta, 'requirements.md'))) return readKiroSpecDocument(pasta);
  return readSpecDocument(pasta);
}


const TIPOS_DEMANDA: KiroDemandType[] = ['Improvement', 'User Story', 'Ticket', 'Incident'];

/**
 * Lê a spec de uma demanda nos DOIS formatos e devolve a forma que o briefing e
 * a validação usam: Kiro (`requirements.md`) ou harness (`requisito.md`, com
 * front YAML). Antes o briefing só lia `requirements.md` e falhava com ENOENT
 * em toda spec criada por `ai spec new`.
 *
 * Do front do harness: `id`, `tipo`, `titulo`, `repos`; as tasks filhas saem
 * de `[Papel] 12345` ou `#12345 [Papel]` no front ou no corpo.
 */
export function readDemandSpec(pasta: string): KiroSpecDocument {
  if (fs.existsSync(path.join(pasta, 'requirements.md'))) return readKiroSpec(pasta);
  const doc = readSpecDocument(pasta);
  const textoFront = Object.entries(doc.front).map(([k, v]) => `${k}: ${v}`).join('\n');
  const texto = `${textoFront}\n${doc.corpo}`;
  const kiro = parseHeader(doc.corpo);
  const filhas = new Map<string, string>();
  for (const m of texto.matchAll(/\[([A-Za-zÀ-ÿ]+)\]\s*#?(\d{3,})/g)) filhas.set(m[2] ?? '', m[1] ?? '');
  for (const m of texto.matchAll(/#(\d{3,})\s*\[([A-Za-zÀ-ÿ]+)\]/g)) filhas.set(m[1] ?? '', m[2] ?? '');
  const tipo = TIPOS_DEMANDA.find((t) => t.toLowerCase() === String(doc.front.tipo ?? '').toLowerCase());
  return {
    dir: pasta,
    arquivo: doc.arquivo,
    header: {
      demandType: tipo ?? kiro.demandType,
      workItemId: doc.front.id ? String(doc.front.id) : kiro.workItemId,
      title: doc.front.titulo ? String(doc.front.titulo) : kiro.title,
      repos: doc.front.repos ? reposDaLinha(String(doc.front.repos)) : kiro.repos,
      childCards: [...filhas].filter(([id]) => id).map(([id, role]) => ({ id, role })),
      sprint: doc.front.sprint ? String(doc.front.sprint) : kiro.sprint,
    },
    corpo: texto,
    criterios: doc.criterios.map((c) => ({ ...c, requisito: Number(/^CA-(\d+)/.exec(c.id)?.[1] ?? 0) })),
  };
}

export function writeSpecDocument(spec: SpecDocument): void {
  // A spec do Kiro é propriedade do Kiro: o harness lê, nunca reescreve.
  if (spec.source === 'kiro') {
    throw new Error(
      `${spec.arquivo}: spec do Kiro (pasta .kiro/specs) é somente leitura para o harness — edite no Kiro.`,
    );
  }

  const front = stringifyYaml(spec.front, { lineWidth: 100 });
  fs.writeFileSync(spec.arquivo, `---\n${front}---\n${spec.corpo}`, 'utf8');
}


/** Acrescenta uma seção no fim do corpo (histórico append-only). */
export function appendHistory(spec: SpecDocument, linha: string): void {
  const bruto = fs.readFileSync(spec.arquivo, 'utf8');
  const partes = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(bruto);
  const corpo = (partes?.[2] ?? '').trimEnd();

  const temHistorico = /^## Histórico\s*$/m.test(corpo);
  const novo = temHistorico ? `${corpo}\n${linha}\n` : `${corpo}\n\n## Histórico\n\n${linha}\n`;

  fs.writeFileSync(spec.arquivo, `---\n${partes?.[1] ?? ''}\n---\n${novo}`, 'utf8');
  spec.corpo = novo;
}

/** Specs do alvo, ordenadas por id. Inclui `spec/` (harness) e `.kiro/specs` (Kiro). */
export function listSpecs(cwd: string): { id: string; estado: string; slug: string; source: SpecSource; dir?: string }[] {
  const out: { id: string; estado: string; slug: string; source: SpecSource; dir?: string }[] = [];

  for (const kiro of listKiroSpecs(cwd)) {
    const header = readKiroSpec(kiro.dir).header;
    out.push({
      id: header.workItemId ?? kiro.slug.split('-')[0] ?? kiro.slug,
      estado: 'em-revisao',
      slug: kiro.slug,
      source: 'kiro',
      dir: kiro.dir,
    });
  }

  const dir = harnessSpecDir(cwd);
  let entradas: fs.Dirent[] = [];

  try {
    entradas = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    entradas = [];
  }

  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;

    const arquivo = path.join(dir, entrada.name, 'requisito.md');
    if (!fs.existsSync(arquivo)) continue;
    // Pasta com os dois formatos: vale o do Kiro, já listado acima (openSpec também o prefere).
    if (out.some((o) => o.source === 'kiro' && o.slug === entrada.name)) continue;

    const front = readSpecDocument(path.join(dir, entrada.name)).front;

    out.push({
      id: front.id ?? entrada.name,
      estado: front.estado ?? 'skeleton',
      slug: entrada.name,
      source: 'harness',
    });
  }

  return out.sort((a, b) => a.id.localeCompare(b.id));
}


export function findSpec(cwd: string, id: string): SpecDocument {
  const disponiveis = listSpecs(cwd);

  const alvo = disponiveis.find((s) => s.id === id || s.slug.startsWith(`${id}-`));

  if (!alvo) {
    throw new Error(
      `spec ${id} não encontrada em ${harnessSpecDirRel(cwd)}/ ou ${KIRO_SPEC_DIR}/. Disponíveis: ${disponiveis.map((s) => s.id).join(', ') || '(nenhuma)'}`,
    );
  }

  return openSpec(cwd, alvo.dir ?? path.join(harnessSpecDir(cwd), alvo.slug));
}


export function slugify(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}
