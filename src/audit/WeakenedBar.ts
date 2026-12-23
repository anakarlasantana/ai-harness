import { matchesAny, type DiffFile } from '../verify/DiffSource.js';

/**
 * WeakenedBar — o diff não pode desligar o que reprova.
 *
 * Algoritmo genérico; os padrões são do alvo (`audit.weakened`). Olha só o que a demanda
 * ADICIONOU: remover um `it.skip` é melhora e não conta. Os casos medidos:
 *
 *   1. linha adicionada que casa um padrão (`it.skip`, `eslint-disable`, `@ts-ignore`...);
 *   2. arquivo de teste apagado;
 *   3. arquivo de barra (threshold, lint) alterado: exige `n/a` com motivo;
 *   4. CT da última rodada registrada que sumiu do plano atual.
 */

export interface WeakenedPolicy {
  addedPatterns: Record<string, string[]>;
  removedTestFiles: string[];
  thresholdFiles: string[];
  ignore: string[];
  planShrink: boolean;
}

export interface WeakenedGap {
  /** Item que a dispensa cita: `weakened:<arquivo>` ou `weakened:<CT>`. */
  subject: string;
  detail: string;
  fix: string;
}

export interface WeakenedInput {
  /** Arquivos do diff, com o caminho já prefixado pelo repo (`sin.frontend/src/x.ts`). */
  files: DiffFile[];
  policy: WeakenedPolicy;
  /** CTs da última rodada registrada e do plano atual (para `planShrink`). */
  plan?: { previous: string[]; current: string[] };
}

function compilar(padroes: Record<string, string[]>): { rotulo: string; re: RegExp }[] {
  const out: { rotulo: string; re: RegExp }[] = [];
  for (const [rotulo, lista] of Object.entries(padroes)) {
    for (const p of lista) {
      try {
        out.push({ rotulo, re: new RegExp(p) });
      } catch {
        throw new Error(`audit.weakened.addedPatterns["${rotulo}"]: regex inválida: ${p}`);
      }
    }
  }
  return out;
}

export function evaluateWeakened(input: WeakenedInput): WeakenedGap[] {
  const { policy } = input;
  const gaps: WeakenedGap[] = [];
  const padroes = compilar(policy.addedPatterns);

  for (const f of input.files) {
    if (matchesAny(f.path, policy.ignore)) continue;

    if (f.status === 'deleted' && matchesAny(f.path, policy.removedTestFiles)) {
      gaps.push({
        subject: `weakened:${f.path}`,
        detail: 'arquivo de teste apagado pelo diff',
        fix: 'restaure o teste ou declare `n/a weakened:<arquivo>: <motivo>` (ex.: teste movido para outro arquivo)',
      });
      continue;
    }

    if (matchesAny(f.path, policy.thresholdFiles) && (f.added.length > 0 || f.removed.length > 0)) {
      gaps.push({
        subject: `weakened:${f.path}`,
        detail: 'configuração de barra (threshold/lint) alterada pelo diff',
        fix: 'desfaça a mudança ou declare `n/a weakened:<arquivo>: <motivo>` explicando por que a barra mudou',
      });
    }

    for (const linha of f.added) {
      const casou = padroes.find((p) => p.re.test(linha.text));
      if (!casou) continue;
      gaps.push({
        subject: `weakened:${f.path}`,
        detail: `${casou.rotulo} adicionado em ${f.path}:${linha.line} → \`${linha.text.trim().slice(0, 120)}\``,
        fix: 'corrija a causa em vez de desligar a verificação, ou declare `n/a weakened:<arquivo>: <motivo>`',
      });
    }
  }

  if (policy.planShrink && input.plan) {
    const atual = new Set(input.plan.current);
    for (const ct of input.plan.previous) {
      if (atual.has(ct)) continue;
      gaps.push({
        subject: `weakened:${ct}`,
        detail: `${ct} estava na última rodada registrada e sumiu do plano`,
        fix: 'devolva o caso ao plano ou declare `n/a weakened:<CT>: <motivo>` (ex.: critério removido do card)',
      });
    }
  }

  return gaps;
}
