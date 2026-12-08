import { ProseAuditor, type ProseReport } from '../context/ProseAuditor.js';

/**
 * ProseGate — a dívida de prosa medida no portão, não num relatório que ninguém abre.
 *
 * FUNDAMENTO (Lauren Tan, 2:02): a prosa é a camada **mais fraca** da pirâmide.
 * Uma regra que já podia ser lint mas ficou em prosa depende de o agente
 * lembrar — e ele não lembra. O `ProseAuditor` classifica cada regra em
 * `lint-existente`, `lint-nova` ou `julgamento`.
 *
 * O QUE ESTE MÓDULO MUDA: transforma essa classificação em **pendência de
 * auditoria**. Antes, a dívida existia e ninguém olhava; agora ela entra no
 * laudo com o número e o arquivo:linha, e o portão pode tratá-la conforme a
 * política do alvo (`prose.maxDebt`).
 */

export interface ProseDebt {
  /** Total de regras em prosa analisadas. */
  total: number;
  /** Regras que já têm lint (poderiam sair da prosa hoje). */
  lintExistente: number;
  /** Regras convertíveis que ainda não têm lint (o trabalho a fazer). */
  lintNova: number;
  /** Regras que exigem julgamento humano (legítimo ficar em prosa). */
  julgamento: number;
  /** Proporção de prosa que poderia ser determinística. */
  debtRatio: number;
  /** Até N exemplos acionáveis (`arquivo:linha`). */
  examples: string[];
  veredicto: 'ok' | 'divida' | 'excessiva';
  detail: string;
}

export interface ProseGateOptions {
  /** Teto de regras convertíveis antes de virar pendência (default 0 = nenhuma). */
  maxDebt?: number;
}

/** Calcula a dívida a partir do relatório do `ProseAuditor`. */
export function evaluateProseDebt(report: ProseReport, opts: ProseGateOptions = {}): ProseDebt {
  const maxDebt = opts.maxDebt ?? 0;
  const acionaveis = [...report.lintExistente, ...report.lintNova];
  const total = report.total;
  const debtRatio = total > 0 ? acionaveis.length / total : 0;

  const exemplos = acionaveis
    .slice(0, 5)
    .map((r) => `${r.origem}${r.lintRule ? ` → ${r.lintRule}` : ` → ${r.sugestao ?? 'lint a criar'}`}`);

  let veredicto: ProseDebt['veredicto'] = 'ok';
  if (acionaveis.length > maxDebt * 3 && acionaveis.length > 3) veredicto = 'excessiva';
  else if (acionaveis.length > maxDebt) veredicto = 'divida';

  return {
    total,
    lintExistente: report.lintExistente.length,
    lintNova: report.lintNova.length,
    julgamento: report.julgamento.length,
    debtRatio,
    examples: exemplos,
    veredicto,
    detail:
      total === 0
        ? 'nenhuma regra em prosa encontrada'
        : `${acionaveis.length}/${total} regra(s) poderiam ser determinísticas ` +
          `(${report.lintExistente.length} já têm lint, ${report.lintNova.length} convertíveis, ` +
          `${report.julgamento.length} exigem julgamento)`,
  };
}

/** Auditoria de prosa a partir do conteúdo de um arquivo de regras do alvo. */
export function auditProseFile(conteudo: string, arquivo: string, opts: ProseGateOptions = {}): ProseDebt {
  return evaluateProseDebt(buildReport(conteudo, arquivo), opts);
}

/** Monta o `ProseReport` a partir do conteúdo, usando a classificação existente. */
function buildReport(conteudo: string, arquivo: string): ProseReport {
  const regras = ProseAuditor.extrairRegras(conteudo, arquivo);
  return {
    arquivo,
    total: regras.length,
    lintExistente: regras.filter((r) => r.verdict === 'lint-existente'),
    lintNova: regras.filter((r) => r.verdict === 'lint-nova'),
    julgamento: regras.filter((r) => r.verdict === 'julgamento'),
  };
}

/** Renderiza a dívida para o laudo (uma seção curta, com exemplo). */
export function renderProseDebt(debt: ProseDebt): string {
  const icone = debt.veredicto === 'ok' ? '✅' : debt.veredicto === 'divida' ? '⚠️' : '⛔';
  const l: string[] = [];
  l.push(`${icone} **Prosa × determinismo:** ${debt.detail}`);
  if (debt.examples.length > 0) {
    l.push('');
    l.push('Regras que já poderiam ser check:');
    for (const e of debt.examples) l.push(`- ${e}`);
  }
  return l.join('\n');
}