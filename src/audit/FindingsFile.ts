import fs from 'node:fs';
import path from 'node:path';
import { classifyFinding, type Finding, type RawFinding } from './FindingClassifier.js';

/**
 * FindingsFile — os achados REAIS de uma auditoria.
 *
 * PROBLEMA QUE CORRIGE (defeito medido): o array de achados do laudo era
 * `const achados = []` e **nunca recebia nada**. O laudo sempre dizia "Nenhum
 * achado", mesmo quando havia P2-1 e P2-2 abertos. O classificador existia e
 * estava testado — faltava a entrada.
 *
 * CONTRATO: o auditor (pessoa ou agente) escreve `achados.json` na pasta da
 * demanda; `--laudo` lê, classifica (com a coerção de prioridade) e usa tanto
 * na decisão quanto na seção "Problemas encontrados".
 *
 *   [
 *     { "title": "Esc não reabre o painel", "where": "capacity/Handler.vue",
 *       "origin": "produto", "priority": "P2", "rule": "AC11/AC17" }
 *   ]
 */

export interface FindingsRead {
  findings: Finding[];
  warnings: string[];
  found: boolean;
}

const ORIGENS = ['produto', 'teste', 'ambiente', 'dado'];
const PRIORIDADES = ['P0', 'P1', 'P2', 'P3', 'n/a'];

/** Lê `achados.json` da demanda e aplica a classificação. */
export function readFindings(auditDir: string, fileName = 'achados.json'): FindingsRead {
  const arquivo = path.join(auditDir, fileName);
  const warnings: string[] = [];

  if (!fs.existsSync(arquivo)) return { findings: [], warnings: [], found: false };

  let bruto: unknown;
  try {
    bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (err) {
    return { findings: [], warnings: [`${fileName} inválido (${(err as Error).message})`], found: false };
  }

  const lista = Array.isArray(bruto)
    ? bruto
    : (bruto as { findings?: unknown[]; achados?: unknown[] }).findings ??
      (bruto as { achados?: unknown[] }).achados ??
      [];

  if (!Array.isArray(lista)) return { findings: [], warnings: [`${fileName}: esperava array de achados`], found: false };

  const findings: Finding[] = [];

  for (const item of lista) {
    const raw = item as Partial<RawFinding>;
    if (typeof raw.title !== 'string' || raw.title.trim().length === 0) {
      warnings.push(`${fileName}: achado sem "title" ignorado`);
      continue;
    }
    if (typeof raw.where !== 'string' || raw.where.trim().length === 0) {
      warnings.push(`"${raw.title}": sem "where" — achado sem local não é rastreável`);
      continue;
    }
    if (raw.origin && !ORIGENS.includes(raw.origin)) {
      warnings.push(`"${raw.title}": origem "${raw.origin}" desconhecida; assumindo produto`);
    }
    if (raw.priority && !PRIORIDADES.includes(raw.priority)) {
      warnings.push(`"${raw.title}": prioridade "${raw.priority}" inválida; será derivada`);
    }

    findings.push(
      classifyFinding({
        title: raw.title.trim(),
        where: raw.where.trim(),
        origin: raw.origin && ORIGENS.includes(raw.origin) ? raw.origin : undefined,
        priority: raw.priority && PRIORIDADES.includes(raw.priority) ? raw.priority : undefined,
        rule: typeof raw.rule === 'string' ? raw.rule : undefined,
      }),
    );
  }

  return { findings, warnings, found: true };
}

/**
 * Achados derivados da medição: o harness também produz achado.
 *
 * Hoje há dois tipos determinísticos que merecem virar linha em "Problemas
 * encontrados": pixel inconsistente e cobertura visual faltando. Eles já
 * entram como pendência do portão; aqui ganham prioridade para o laudo.
 */
export function findingsFromMeasurements(input: {
  pixelGaps: { kind: string; subject: string; detail: string; measured: string }[];
  matrixGaps: { kind: string; subject: string; detail: string }[];
}): Finding[] {
  const out: Finding[] = [];

  for (const p of input.pixelGaps) {
    out.push(
      classifyFinding({
        title: `Inconsistência de pixel: ${p.detail}`,
        where: p.subject,
        origin: 'produto',
        priority: p.kind === 'theme-mismatch' ? 'P2' : 'P3',
        rule: `pixel:${p.kind} (${p.measured})`,
      }),
    );
  }

  for (const g of input.matrixGaps) {
    const prioridade = g.kind === 'theme-missing' || g.kind === 'capture-missing' ? 'P2' : 'P3';
    out.push(
      classifyFinding({
        title: `Evidência visual: ${g.detail}`,
        where: g.subject,
        origin: 'teste',
        priority: prioridade,
        rule: `matriz:${g.kind}`,
      }),
    );
  }

  return out;
}

/** Anexa achados de uma fonte à outra, sem duplicar (mesmo título + local). */
export function mergeFindings(base: Finding[], extra: Finding[]): Finding[] {
  const vistos = new Set(base.map((f) => `${f.title}|${f.where}`));
  const out = [...base];
  for (const f of extra) {
    const chave = `${f.title}|${f.where}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push(f);
  }
  return out;
}