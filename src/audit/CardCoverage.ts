import fs from 'node:fs';
import path from 'node:path';
import type { ParsedPlan } from './TestPlanParser.js';

/**
 * CardCoverage — o card é a fonte, o plano é a proposta.
 *
 * REGRA DO ALVO (`AGENTS.md` §10, regra 7): "a fonte principal é o card no
 * Azure DevOps, não a spec". Mas o harness lia só o plano que o agente
 * escreveu — se o plano cobrisse 6 dos 10 critérios do card, o laudo aprovava
 * os 6 e **os 4 restantes desapareciam**.
 *
 * Este módulo fecha isso: recebe os critérios do card e o plano, e aponta
 * **critério sem CT**. Não lê o Azure sozinho (o MCP é do alvo); recebe o
 * recorte que o alvo já extraiu (`card.json`) — assim continua genérico.
 *
 *   { "workItemId": "61321", "criteria": [
 *       { "id": "AC-1", "text": "QUANDO ... ENTÃO ..." } ] }
 */

export interface CardCriterion {
  /** `AC-1`, `AC-1.2`, `CA-3` — o id que o plano deve citar. */
  id: string;
  /** Texto do critério (para o laudo). */
  text?: string;
  /** Requisito a que pertence (quando o card separa em requisitos). */
  requirement?: string;
}

export interface CardRead {
  workItemId?: string;
  criteria: CardCriterion[];
  warnings: string[];
  found: boolean;
}

export interface CardGap {
  criterion: string;
  detail: string;
}

export interface CardCoverage {
  total: number;
  covered: string[];
  gaps: CardGap[];
  /** Critérios do plano que não existem no card (plano inventou). */
  invented: { ct: string; requirement: string }[];
}

/** Lê `card.json` da pasta da demanda. */
export function readCard(auditDir: string, fileName = 'card.json'): CardRead {
  const arquivo = path.join(auditDir, fileName);
  if (!fs.existsSync(arquivo)) {
    return { criteria: [], warnings: [`sem ${fileName}: cobertura do card não conferida`], found: false };
  }

  let bruto: unknown;
  try {
    bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (err) {
    return { criteria: [], warnings: [`${fileName} inválido (${(err as Error).message})`], found: false };
  }

  const obj = bruto as { workItemId?: string; criteria?: unknown[]; acs?: unknown[]; id?: string };
  const lista = obj.criteria ?? obj.acs ?? [];
  const warnings: string[] = [];

  if (!Array.isArray(lista)) {
    return { criteria: [], warnings: [`${fileName}: esperava "criteria" como array`], found: false };
  }

  const criteria: CardCriterion[] = [];
  for (const item of lista) {
    const c = item as Partial<CardCriterion & { criterion?: string }>;
    const id = typeof c.id === 'string' ? c.id : typeof c.criterion === 'string' ? c.criterion : '';
    if (!id.trim()) {
      warnings.push(`${fileName}: critério sem "id" ignorado`);
      continue;
    }
    criteria.push({
      id: id.trim().toUpperCase(),
      text: typeof c.text === 'string' ? c.text : undefined,
      requirement: typeof c.requirement === 'string' ? c.requirement : undefined,
    });
  }

  return { workItemId: obj.workItemId ?? obj.id, criteria, warnings, found: true };
}

/** Normaliza id de requisito para comparar (`AC1` == `AC-1`, `ac 1` == `AC-1`). */
export function normalizeRequirement(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^(AC|CA|RN|PR|HS|MS)-?(\d)/, '$1-$2');
}

/**
 * Confere a cobertura do card pelo plano.
 *
 * Um critério está coberto quando **algum CT** do plano cita o id. Isso segue a
 * mesma regra do `TestPlanParser` (o plano declara o requisito por CT).
 */
export function checkCardCoverage(plan: ParsedPlan | null, card: CardRead): CardCoverage {
  if (!card.found || !plan) {
    return { total: card.criteria.length, covered: [], gaps: [], invented: [] };
  }

  const citados = new Set(plan.cases.flatMap((c) => c.requirements.map(normalizeRequirement)));
  const doCard = new Set(card.criteria.map((c) => normalizeRequirement(c.id)));

  const covered = [...doCard].filter((id) => citados.has(id));
  const gaps: CardGap[] = card.criteria
    .filter((c) => !citados.has(normalizeRequirement(c.id)))
    .map((c) => ({
      criterion: c.id,
      detail: `critério do card sem CT no plano${c.text ? `: "${c.text.slice(0, 80)}"` : ''}`,
    }));

  // O plano cita requisito que o card não tem: pode ser de outro card, ou
  // inventado. Vira aviso, não bloqueio (o time pode ter fonte adicional).
  const invented = plan.cases
    .flatMap((c) => c.requirements.map((r) => ({ ct: c.id, requirement: r })))
    .filter((r) => !doCard.has(normalizeRequirement(r.requirement)));

  return { total: card.criteria.length, covered, gaps, invented };
}

/** Resumo para o CLI/laudo. */
export function summarizeCardCoverage(cov: CardCoverage, found: boolean): string {
  if (!found) return 'card não conferido (sem card.json)';
  if (cov.total === 0) return 'card sem critérios declarados';
  return `${cov.covered.length}/${cov.total} critério(s) do card coberto(s)` +
    (cov.gaps.length > 0 ? ` · ${cov.gaps.length} sem CT` : '');
}