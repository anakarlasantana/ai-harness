import type { ParsedPlan } from './TestPlanParser.js';

/**
 * ResponseCoverage — cobre as OPÇÕES de resposta do fluxo (partição de
 * equivalência), não só a existência de feliz/triste que a `PathCoverage`
 * mede. Rework 72439 (HU 70154): o plano cobriu os CA do card e as 6
 * categorias tristes, passou no portão, e o rework achou 5 classes de resposta
 * que nenhum CT tocou.
 *
 * A lista de classes vem de `audit.plan.responseFamilies` (conhecimento do
 * time, cresce por `ai ops lessons capture`). Cada família tem `detect` (o
 * arquivo cujo diff ativa a exigência — mesmo princípio de
 * `impact.requireTouchedFilesInMap`) e `variants`.
 *
 * O plano cobre uma variante quando ela aparece na coluna `Resposta` de um CT.
 * Dispensa: `n/a resposta:<variante>: <motivo>`.
 *
 * CUSTO: zero crédito de modelo. Só leitura de dados já parseados.
 */

export interface ResponseFamily {
  /**
   * Um ou mais fragmentos/glob do path que **fazem parte do fluxo**. A família
   * ativa se o diff tocar qualquer um deles. Use a lista com os arquivos de
   * todos os pontos do fluxo (conversor, serviço, use-case, controller,
   * componente) — não só o arquivo que nasceu com o rework: o fluxo é
   * consumido por outros arquivos que a demanda pode alterar.
   */
  detect: string | string[];
  /** Classes de equivalência / valor limite / combinação exigidas. */
  variants: string[];
}

/** Casar um arquivo do diff contra um ou mais padrões do fluxo. */
export function matchesDetect(arquivo: string, detect: string | string[] | undefined): boolean {
  const padroes = Array.isArray(detect) ? detect : detect ? [detect] : [];
  const alvo = arquivo.replace(/\\/g, '/');
  return padroes.some((p) => {
    const pad = String(p ?? '').replace(/\\/g, '/');
    if (!pad) return false;
    if (pad.includes('*')) {
      const re = new RegExp(
        '^' + pad.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$',
      );
      return re.test(alvo);
    }
    return alvo.includes(pad) || alvo.endsWith(pad);
  });
}

export interface ResponseGap {
  kind: 'response';
  subject: string;
  detail: string;
}

export interface ResponseCoverageOptions {
  families: Record<string, ResponseFamily>;
  /** Arquivos alterados no diff (caminhos relativos). */
  diff: string[];
  /** Dispensas aceitas (`item === 'resposta:<variante>'`). */
  waived?: { item: string; reason: string }[];
}

export interface ResponseCoverageReport {
  feliz: string[];
  triste: string[];
  semCaminho: string[];
  gaps: ResponseGap[];
  /** Variantes cobertas (aparecem na coluna Resposta de algum CT). */
  covered: string[];
  /** Famílias ativas (o detect casou com o diff). */
  activeFamilies: string[];
}

/** Normaliza a célula da coluna Resposta em classes (vírgula, `;` ou `+`). */
export function responseClasses(resposta: string | undefined): string[] {
  if (!resposta) return [];
  return resposta
    .split(/[,;+]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Mede a cobertura de respostas do fluxo.
 * `diff` vazio ⇒ nenhuma família ativa (não há classe a cobrir).
 */
export function evaluateResponseCoverage(
  plan: ParsedPlan,
  opts: ResponseCoverageOptions,
): ResponseCoverageReport {
  const diff = (opts.diff ?? []).map((d) => d.replace(/\\/g, '/'));
  const covered = new Set<string>();
  for (const c of plan.cases) for (const cl of responseClasses(c.resposta)) covered.add(cl);

  const gaps: ResponseGap[] = [];
  const activeFamilies: string[] = [];

  for (const [name, fam] of Object.entries(opts.families ?? {})) {
    const ativa = diff.length > 0 && diff.some((f) => matchesDetect(f, fam.detect));
    if (!ativa) continue;
    activeFamilies.push(name);

    for (const variante of fam.variants ?? []) {
      const v = String(variante).toLowerCase();
      if (covered.has(v)) continue;
      if ((opts.waived ?? []).some((w) => w.item === `resposta:${v}`)) continue;
      gaps.push({
        kind: 'response',
        subject: `resposta:${v}`,
        detail: `variante "${v}" da família "${name}" sem CT na coluna Resposta (declare um CT ou \`n/a resposta:${v}: <motivo>\`)`,
      });
    }
  }

  return {
    feliz: [],
    triste: [],
    semCaminho: [],
    gaps,
    covered: [...covered],
    activeFamilies,
  };
}

/** Uma linha para o laudo/resumo. */
export function summarizeResponseCoverage(report: ResponseCoverageReport): string {
  return (
    `resposta: ${report.covered.length} classe(s) coberta(s)` +
    (report.activeFamilies.length > 0 ? ` · famílias ativas: ${report.activeFamilies.join(', ')}` : '') +
    (report.gaps.length > 0 ? ` · ${report.gaps.length} lacuna(s)` : ' · ok')
  );
}
