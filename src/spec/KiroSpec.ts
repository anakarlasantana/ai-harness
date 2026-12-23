import fs from 'node:fs';
import path from 'node:path';
import { harnessSpecDir, KIRO_SPEC_DIR } from './SpecPaths.js';

/**
 * Parser das specs escritas pelo Kiro (`.kiro/specs/<slug>/requirements.md`).
 *
 * DIFERENÇA DE FORMATO em relação ao harness (`spec/<ID>/requisito.md`):
 * - sem frontmatter YAML;
 * - critérios dentro de `### Critérios de Aceite`, lista numerada em EARS
 *   (`1. QUANDO ... ENTÃO o sistema DEVE ...`), inclusive sub-itens (`2a.`);
 * - o tipo da demanda aparece no cabeçalho (`**Improvement:**`, `**HU:**`);
 * - as tasks filhas do Azure DevOps aparecem em `**Cards filhos:**`.
 *
 * O harness NÃO reescreve a spec do Kiro: ele lê. A conversão preserva o texto
 * original de cada critério, porque é esse texto que o humano aprova.
 */

export type KiroDemandType = 'Improvement' | 'User Story' | 'Ticket' | 'Incident' | 'Desconhecido';

export interface KiroCriterion {
  /** `CA-<requisito>.<indice>` — estável entre execuções. */
  id: string;
  /** Texto EARS do critério (sub-itens anexados). */
  texto: string;
  /** Número do requisito a que pertence (`## Requisito 1`). */
  requisito: number;
  /** Prova declarada (`prova: unit:...`), quando o time já preencheu. */
  prova: string | null;
}

export interface KiroSpecHeader {
  demandType: KiroDemandType;
  /** ID da work item no Azure DevOps. */
  workItemId: string | null;
  title: string;
  /** Repos citados no cabeçalho (`**Repo:**` / `**Repos:**`). */
  repos: string[];
  /** Cards filhos declarados (`**Cards filhos:** #68169 [DBA]`). */
  childCards: { id: string; role: string }[];
  sprint: string | null;
}

export interface KiroSpecDocument {
  dir: string;
  arquivo: string;
  header: KiroSpecHeader;
  corpo: string;
  criterios: KiroCriterion[];
}

const RE_HEADING_REQUISITO = /^##\s+Requisito\s+(\d+)/i;
const RE_SECAO_CA = /^###\s+Crit[ée]rios de Aceite/i;
const RE_ITEM_NUMERADO = /^(\d+)([a-z]?)\)?[.)]?\s+(.*)$/;
const RE_ITEM_MARKDOWN = /^[-*]\s+\*\*(CA-\d+(?:\.\d+)?)\*\*\s*[—–-]\s*(.+)$/;
const RE_PROVA = /^\s+prova:\s*`([^`]+)`\s*$/;
const RE_QUALQUER_SECAO = /^#{2,3}\s+/;

/** Lê `requirements.md` de uma pasta de spec do Kiro. */
export function readKiroSpec(dir: string): KiroSpecDocument {
  const arquivo = path.join(dir, 'requirements.md');
  const texto = fs.readFileSync(arquivo, 'utf8');

  return {
    dir,
    arquivo,
    header: parseHeader(texto),
    corpo: texto,
    criterios: parseKiroCriteria(texto),
  };
}
/**
 * Nomes de repositório numa linha `**Repos:** a, b`. Genérico: aceita o nome
 * entre crases ou qualquer token com `.`, `-` ou `_` (forma de nome de repo),
 * sem conhecer nenhum repositório.
 */
export function reposDaLinha(linha: string): string[] {
  const entreCrases = [...linha.matchAll(/`([\w.-]+)`/g)].map((m) => m[1] ?? '');
  if (entreCrases.length) return entreCrases.filter(Boolean);
  return linha
    .split(/[\s,;|]+/)
    .map((t) => t.replace(/^[(\[]+|[)\].:]+$/g, ''))
    .filter((t) => /^[A-Za-z0-9][\w-]*[.\-_][\w.-]+$/.test(t));
}

/** Cabeçalho: tipo da demanda, work item, repos, cards filhos e sprint. */
export function parseHeader(texto: string): KiroSpecHeader {
  const cabecalho = texto.split('\n## ')[0] ?? texto;

  return {
    demandType: detectDemandType(cabecalho),
    workItemId: firstMatch(cabecalho, /^\*\*(?:Improvement|HU|User Story|Ticket|Incident|Hist[óo]ria):\*\*\s*#?(\d+)/im),
    title: parseTitle(cabecalho),
    repos: [...cabecalho.matchAll(/\*\*Repos?:?\*\*\s*([^\n]+)/g)]
      .flatMap((m) => reposDaLinha(m[1] ?? ''))
      .filter((repo, indice, todos) => todos.indexOf(repo) === indice),
    childCards: [...cabecalho.matchAll(/#(\d+)\s*\[([A-Za-zÀ-ÿ]+)\]/g)].map((m) => ({
      id: m[1] ?? '',
      role: m[2] ?? '',
    })),
    sprint: firstMatch(cabecalho, /\*\*Sprint:?\*\*\s*([^\n*]+)/i),
  };
}

/** Detecta o tipo da demanda pelo cabeçalho (fallback: `Natureza: Incidente`). */
export function detectDemandType(texto: string): KiroDemandType {
  const t = texto.toLowerCase();

  if (/\*\*improvement:?\*\*/.test(t) || /\bimprovement\b\s*[:\-]?\s*\d/.test(t)) return 'Improvement';
  if (/\*\*(hu|user story|hist[óo]ria):?\*\*/.test(t)) return 'User Story';
  if (/\*\*ticket:?\*\*/.test(t)) return 'Ticket';
  if (/natureza:?\*\*\s*incidente/.test(t)) return 'Incident';

  return 'Desconhecido';
}



/**
 * Critérios de aceite no formato do Kiro.
 *
 * - cada `## Requisito N` zera o escopo;
 * - dentro de `### Critérios de Aceite`, cada item numerado vira `CA-N.<n>`;
 * - sub-itens (`2a.`) viram `CA-N.2a`;
 * - linhas de continuação (indentadas) são anexadas ao critério anterior.
 */
export function parseKiroCriteria(texto: string): KiroCriterion[] {
  const criterios: KiroCriterion[] = [];
  let requisito = 0;
  let dentroDeCA = false;
  let atual: KiroCriterion | null = null;

  for (const linha of texto.split('\n')) {
    const headingRequisito = RE_HEADING_REQUISITO.exec(linha);
    if (headingRequisito) {
      requisito = Number(headingRequisito[1]);
      dentroDeCA = false;
      atual = null;
      continue;
    }

    if (RE_SECAO_CA.test(linha)) {
      dentroDeCA = true;
      atual = null;
      continue;
    }

    if (!dentroDeCA) continue;

    if (RE_QUALQUER_SECAO.test(linha) && !RE_ITEM_NUMERADO.test(linha)) {
      dentroDeCA = false;
      atual = null;
      continue;
    }

    const prova = RE_PROVA.exec(linha);
    if (prova?.[1] && atual) {
      atual.prova = prova[1].trim();
      continue;
    }

    const itemHarness = RE_ITEM_MARKDOWN.exec(linha);
    if (itemHarness?.[1] && itemHarness[2]) {
      atual = { id: itemHarness[1], texto: itemHarness[2].trim(), requisito, prova: null };
      criterios.push(atual);
      continue;
    }

    const item = RE_ITEM_NUMERADO.exec(linha);
    if (item?.[1] && item[3]) {
      atual = {
        id: `CA-${requisito}.${item[1]}${item[2] ?? ''}`,
        texto: item[3].trim(),
        requisito,
        prova: null,
      };
      criterios.push(atual);
      continue;
    }

    if (atual && /^\s{2,}\S/.test(linha) && !/^\s*[-*]\s/.test(linha)) {
      atual.texto = `${atual.texto} ${linha.trim()}`.replace(/\s+/g, ' ');
    }
  }

  return criterios;
}

function parseTitle(cabecalho: string): string {
  const h1 = /^#\s+(.+)$/m.exec(cabecalho);
  if (!h1?.[1]) return '';

  return h1[1]
    .replace(/^(Requirements|Requisitos)\s*[—–-]\s*/i, '')
    .replace(/\s*\((?:Improvement|HU|User Story|Ticket)\s*#?\d+\)\s*$/i, '')
    .trim();
}

function firstMatch(texto: string, regex: RegExp): string | null {
  const m = regex.exec(texto);
  return m?.[1]?.trim() ?? null;
}

/** Pasta de spec do Kiro IDE no workspace (`<root>/.kiro/specs`). */
export function kiroSpecsDir(root: string): string {
  return path.join(root, KIRO_SPEC_DIR);
}

/**
 * Pastas onde procurar spec no formato do Kiro (`requirements.md`): primeiro a pasta única do
 * harness (`demands.specDir`), depois `.kiro/specs`. O Kiro IDE e o harness podem escrever na
 * mesma pasta; `.kiro/specs` continua lida para quem ainda não migrou.
 */
export function kiroSpecSearchDirs(root: string): string[] {
  return [harnessSpecDir(root), kiroSpecsDir(root)];
}

/** Lista specs do Kiro (pastas que contêm `requirements.md`), sem repetir o mesmo slug. */
export function listKiroSpecs(root: string): { slug: string; dir: string }[] {
  const vistos = new Map<string, { slug: string; dir: string }>();

  for (const base of kiroSpecSearchDirs(root)) {
    let entradas: fs.Dirent[] = [];

    try {
      entradas = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const e of entradas) {
      if (!e.isDirectory() || vistos.has(e.name)) continue;
      if (!fs.existsSync(path.join(base, e.name, 'requirements.md'))) continue;
      vistos.set(e.name, { slug: e.name, dir: path.join(base, e.name) });
    }
  }

  return [...vistos.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}
