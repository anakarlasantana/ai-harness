import fs from 'node:fs';
import path from 'node:path';
import { allocatedForStage } from '../context/resolution.js';
import type { LocalContextConfig } from '../context/LocalContextLoader.js';

/**
 * CostReport — quanto cada etapa custou, em crédito.
 *
 * PROBLEMA: o harness dizia "otimiza tokens", mas não registrava consumo. Sem
 * número, toda afirmação de economia é fé — e o defeito real (a tabela de
 * `agents.byStage` sendo ignorada) ficou meses invisível porque nada media.
 *
 * O QUE CONTA: multiplicador da tabela `agents.credits` do alvo, lido de
 * `kiro-cli chat --list-models`. O harness não aprova preço: ele lê o que o
 * alvo declarou e calcula.
 *
 * CUSTO DESTE MÓDULO: zero crédito. Lê JSON e soma.
 */

export interface CostEntry {
  /** Etapa (`spec`, `code`, `review`…). */
  stage: string;
  model: string;
  effort?: string;
  /** Multiplicador declarado do modelo (1.0 = referência). */
  credits: number;
  /** Unidades executadas (chamadas/iterações). */
  units: number;
  /** Demanda (`71354`) quando conhecida. */
  demand?: string;
  /** Quando ocorreu (ISO). */
  at?: string;
}

export interface CostReport {
  entries: CostEntry[];
  /** Total de crédito ponderado. */
  total: number;
  /** Média por unidade. */
  averagePerUnit: number;
  byStage: { stage: string; units: number; credits: number; model: string }[];
  byModel: { model: string; units: number; credits: number }[];
  /** Inconsistências: etapa declarada sem alocação, modelo fora do catálogo. */
  warnings: string[];
}

/** Peso de um modelo: `agents.credits` do alvo, default 1.0 (desconhecido). */
export function creditFor(model: string | undefined, credits: Record<string, number> = {}): number {
  if (!model) return 1;
  return credits[model] ?? 1;
}

/**
 * Custo **esperado** da configuração: soma do crédito de cada etapa declarada,
 * uma unidade cada. É o baseline contra o qual o real é comparado.
 *
 * A pergunta que isto responde: "minha tabela de etapas está barata?" — se
 * `code` ainda aparece com 2.20x, a alocação não foi aplicada.
 */
export function expectedConfigCost(
  local: LocalContextConfig,
  stages?: string[],
): { stage: string; model: string; credits: number; source: string }[] {
  const credits = (local.agents?.credits ?? {}) as Record<string, number>;
  const alvo = stages ?? Object.keys(local.agents?.byStage ?? {});

  return alvo.map((stage) => {
    const aloc = allocatedForStage(stage, local);
    return {
      stage,
      model: aloc.model ?? '(default)',
      credits: creditFor(aloc.model, credits),
      source: aloc.source,
    };
  });
}

/** Agrega as entradas em relatório. */
export function summarizeCost(entries: CostEntry[]): CostReport {
  const warnings: string[] = [];

  const byStageMap = new Map<string, { units: number; credits: number; model: string }>();
  const byModelMap = new Map<string, { units: number; credits: number }>();

  let total = 0;
  let units = 0;

  for (const e of entries) {
    const custo = e.credits * e.units;
    total += custo;
    units += e.units;

    const s = byStageMap.get(e.stage) ?? { units: 0, credits: 0, model: e.model };
    s.units += e.units;
    s.credits += custo;
    byStageMap.set(e.stage, s);

    const m = byModelMap.get(e.model) ?? { units: 0, credits: 0 };
    m.units += e.units;
    m.credits += custo;
    byModelMap.set(e.model, m);

    if (e.credits === 1 && e.model !== 'auto') {
      warnings.push(`${e.stage}: modelo "${e.model}" sem multiplicador em agents.credits — custo assumido 1.00x`);
    }
  }

  return {
    entries,
    total: Number(total.toFixed(4)),
    averagePerUnit: units > 0 ? Number((total / units).toFixed(4)) : 0,
    byStage: [...byStageMap.entries()]
      .map(([stage, v]) => ({ stage, ...v }))
      .sort((a, b) => b.credits - a.credits),
    byModel: [...byModelMap.entries()]
      .map(([model, v]) => ({ model, ...v }))
      .sort((a, b) => b.credits - a.credits),
    warnings: [...new Set(warnings)],
  };
}

/** Lê os registros de execução de `.harness/tasks/*.json` (memória episódica). */
export function readCostEntries(root: string, filtro?: string): CostEntry[] {
  const dir = path.join(root, '.harness', 'tasks');
  if (!fs.existsSync(dir)) return [];

  const entries: CostEntry[] = [];

  for (const arquivo of fs.readdirSync(dir)) {
    if (!arquivo.endsWith('.json')) continue;
    if (filtro && !arquivo.includes(filtro)) continue;

    try {
      const bruto = JSON.parse(fs.readFileSync(path.join(dir, arquivo), 'utf8')) as Record<string, unknown>;
      const cost = bruto.cost as CostEntry[] | undefined;
      if (Array.isArray(cost)) entries.push(...cost);
    } catch {
      // arquivo ilegível não derruba o relatório
    }
  }

  return entries;
}

/** Grava `custo.json` na pasta da auditoria (medido desta demanda). */
export function writeAuditCost(
  auditDir: string,
  id: string,
  phases: { spec: CostEntry[]; implementacao: CostEntry[]; auditoria: CostEntry[] },
): void {
  const resumo = {
    id,
    at: new Date().toISOString(),
    fases: Object.fromEntries(
      Object.entries(phases).map(([fase, entradas]) => {
        const r = summarizeCost(entradas);
        return [fase, { entradas: entradas.length, total: r.total, porEtapa: r.byStage }];
      }),
    ),
    total: Object.values(phases).reduce((acc, e) => acc + summarizeCost(e).total, 0),
  };

  fs.mkdirSync(auditDir, { recursive: true });
  fs.writeFileSync(path.join(auditDir, 'custo.json'), JSON.stringify(resumo, null, 2), 'utf8');
}

/** Renderiza o custo **esperado** da configuração (0 execução, 0 crédito). */
export function renderExpectedCost(local: LocalContextConfig): string {
  const linhas = expectedConfigCost(local);
  const total = linhas.reduce((acc, l) => acc + l.credits, 0);

  const out: string[] = [];
  out.push('');
  out.push('── Custo esperado da configuração (1 unidade por etapa)');
  out.push('   etapa      modelo              créditos  fonte');
  for (const l of linhas.sort((a, b) => b.credits - a.credits)) {
    out.push(
      `   ${l.stage.padEnd(10)} ${l.model.padEnd(18)} ${l.credits.toFixed(2).padStart(8)}  ${l.source}`,
    );
  }
  out.push(`   ${'TOTAL'.padEnd(10)} ${''.padEnd(18)} ${total.toFixed(2).padStart(8)}`);
  out.push('');
  return out.join('\n');
}

/** Renderiza o custo REAL medido. */
export function renderCost(report: CostReport): string {
  const out: string[] = [];
  out.push('');
  out.push(`── Custo medido: ${report.total.toFixed(2)} crédito(s) em ${report.entries.length} entrada(s)`);

  if (report.entries.length === 0) {
    out.push('   (sem execuções registradas — só o custo esperado da configuração está disponível)');
    out.push('');
    return out.join('\n');
  }

  out.push('   por etapa:');
  for (const s of report.byStage) {
    out.push(`     ${s.stage.padEnd(12)} ${String(s.units).padStart(3)} un. × ${s.model.padEnd(18)} = ${s.credits.toFixed(2)}`);
  }
  out.push('   por modelo:');
  for (const m of report.byModel) {
    out.push(`     ${m.model.padEnd(20)} ${String(m.units).padStart(3)} un. = ${m.credits.toFixed(2)}`);
  }
  for (const w of report.warnings) out.push(`   ! ${w}`);
  out.push('');
  return out.join('\n');
}
