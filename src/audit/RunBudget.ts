/**
 * RunBudget — quantas vezes a mesma suíte pode rodar antes de virar decisão.
 *
 * PROBLEMA MEDIDO: numa auditoria real, o orçamento de 3 execuções foi gasto
 * por erros de PREMISSA DO SPEC (a chave de um campo, a forma da mensagem) e
 * seis casos de teste ficaram `INCONCLUSIVO` — não porque o produto falhou, mas
 * porque a verificação do produto acabou. O veredito virou "aprovado com
 * restrição" por um detalhe de configuração, não por qualidade.
 *
 * TRÊS CORREÇÕES, todas determinísticas:
 *   1. **isolamento por CT**: cada caso roda em seu próprio comando; um erro
 *      de premissa em CT-001 não impede CT-007..011 de rodar;
 *   2. **só conta o que rodou**: execução que não executou teste (erro de
 *      carga do spec) não consome orçamento;
 *   3. **rodada nova é decisão**: `--reauditoria "<motivo>"` abre rodada e o
 *      motivo fica registrado; sem isso, o teto vale.
 *
 * Fundamento (Lauren Tan): "do not hide failures" — e também não esconder a
 * cobertura que faltou. `INCONCLUSIVO` por orçamento é dívida declarada, não
 * ausência de resposta.
 */

export type BudgetState = 'disponivel' | 'esgotado' | 'rodada-inexistente';

export interface BudgetRun {
  /** Número da execução dentro da rodada (1..N). */
  index: number;
  startedAt: string;
  /** Filtro aplicado (`CT-001` ou vazio = todos). */
  filter: string;
  /** Execução que não rodou teste nenhum não consome orçamento. */
  counted: boolean;
  exitCode: number | null;
}

export interface BudgetRound {
  index: number;
  /** Motivo declarado na reauditoria (obrigatório a partir da rodada 2). */
  reason?: string;
  runs: BudgetRun[];
}

export interface BudgetLog {
  rounds: BudgetRound[];
}

export interface CanRunResult {
  allowed: boolean;
  state: BudgetState;
  round: number;
  used: number;
  max: number;
  reason: string;
}

/** Lê o log de execuções (tolerante a arquivo ausente ou linha estranha). */
export function parseBudgetLog(texto: string): BudgetLog {
  const rounds: BudgetRound[] = [];
  let atual: BudgetRound | null = null;

  for (const linha of texto.split('\n')) {
    const bruta = linha.trim();
    if (!bruta) continue;

    const rodada = /^--\s*rodada(?:\s+(\d+))?\s*:?\s*(.*)$/.exec(bruta);
    if (rodada) {
      const numero = rodada[1] ? Number(rodada[1]) : rounds.length + 1;
      atual = { index: numero, reason: rodada[2]?.trim() || undefined, runs: [] };
      rounds.push(atual);
      continue;
    }

    const exec = /^exec\s+(\d+)\s+(\S+)\s*(.*)$/.exec(bruta);
    if (exec) {
      if (!atual) {
        atual = { index: 1, runs: [] };
        rounds.push(atual);
      }
      const resto = exec[3] ?? '';
      const exitMatch = /exit=(-?\d+|null)/.exec(resto);
      const filtroMatch = /grep=(\S*)/.exec(resto);
      const contaMatch = /counted=(sim|nao)/.exec(resto);
      atual.runs.push({
        index: Number(exec[1]),
        startedAt: exec[2] ?? '',
        filter: filtroMatch?.[1] ?? '',
        counted: contaMatch ? contaMatch[1] === 'sim' : true,
        exitCode: exitMatch ? (exitMatch[1] === 'null' ? null : Number(exitMatch[1])) : null,
      });
    }
  }

  return { rounds };
}

/** Serializa de volta (append-only: o CLI acrescenta, nunca reescreve). */
export function serializeBudgetLog(log: BudgetLog): string {
  const linhas: string[] = [];
  for (const r of log.rounds) {
    linhas.push(r.index === 1 && !r.reason ? '-- rodada 1' : `-- rodada ${r.index}: ${r.reason ?? ''}`.trim());
    for (const run of r.runs) {
      linhas.push(
        `exec ${run.index} ${run.startedAt} ` +
          `grep=${run.filter} exit=${run.exitCode ?? 'null'} counted=${run.counted ? 'sim' : 'nao'}`,
      );
    }
  }
  return linhas.join('\n') + (linhas.length > 0 ? '\n' : '');
}

/** A rodada corrente é a última declarada. */
export function currentRound(log: BudgetLog): BudgetRound | null {
  return log.rounds.length > 0 ? (log.rounds[log.rounds.length - 1] ?? null) : null;
}

/**
 * Posso rodar?
 *
 * `--reauditoria` abre rodada nova **só com motivo** — o motivo é o que impede
 * "rodar de novo até passar" disfarçado de reauditoria.
 */
export function canRun(
  log: BudgetLog,
  maxRuns: number,
  opts: { reauditoria?: string } = {},
): CanRunResult {
  if (opts.reauditoria !== undefined && opts.reauditoria.trim().length < 3) {
    return {
      allowed: false,
      state: 'esgotado',
      round: currentRound(log)?.index ?? 1,
      used: 0,
      max: maxRuns,
      reason: '--reauditoria exige um motivo com pelo menos 3 caracteres',
    };
  }

  const rodada = currentRound(log);
  if (!rodada) {
    return {
      allowed: true,
      state: 'rodada-inexistente',
      round: 1,
      used: 0,
      max: maxRuns,
      reason: 'primeira execução; orçamento intacto',
    };
  }

  const usados = rodada.runs.filter((r) => r.counted).length;
  const esgotado = usados >= maxRuns && opts.reauditoria === undefined;

  return {
    allowed: !esgotado,
    state: esgotado ? 'esgotado' : 'disponivel',
    round: rodada.index,
    used: usados,
    max: maxRuns,
    reason: esgotado
      ? `orçamento esgotado: ${usados}/${maxRuns} na rodada ${rodada.index}. ` +
        'Classifique cada falha e registre; rode de novo só com --reauditoria "<motivo>"'
      : opts.reauditoria !== undefined
        ? `reauditoria: ${opts.reauditoria}`
        : `${maxRuns - usados} execução(ões) restante(s) na rodada ${rodada.index}`,
  };
}

/**
 * Registra a execução (append-only) e diz se ela contou no orçamento.
 *
 * Execução sem teste executado NÃO consome orçamento — é o erro de carga do
 * spec, que não mediu o produto. Fica registrada como `counted=nao` para não
 * virar porta de fuga silenciosa.
 */
export function recordRun(
  log: BudgetLog,
  run: { startedAt: string; filter?: string; totalTests: number; exitCode: number | null },
  opts: { reauditoria?: string } = {},
): { log: BudgetLog; counted: boolean; round: number } {
  const rounds = log.rounds.map((r) => ({ ...r, runs: [...r.runs] }));

  if (opts.reauditoria !== undefined) {
    rounds.push({ index: rounds.length + 1, reason: opts.reauditoria.trim(), runs: [] });
  }
  if (rounds.length === 0) rounds.push({ index: 1, runs: [] });

  const rodada = rounds[rounds.length - 1];
  if (!rodada) return { log: { rounds }, counted: false, round: 1 };

  const counted = run.totalTests > 0;
  rodada.runs.push({
    index: rodada.runs.length + 1,
    startedAt: run.startedAt,
    filter: run.filter ?? '',
    counted,
    exitCode: run.exitCode,
  });

  return { log: { rounds }, counted, round: rodada.index };
}

/**
 * Com `isolation: per-ct`, o CLI roda um comando por caso em vez de `--grep`
 * único: um erro de premissa derruba um caso, não a série inteira.
 */
export function perCaseCommands(
  cases: { id: string }[],
  baseCommand: string,
): { id: string; command: string }[] {
  return cases.map((c) => ({ id: c.id, command: `${baseCommand} --grep "${c.id}"` }));
}

/** Resumo para o CLI/laudo. */
export function describeBudget(log: BudgetLog, maxRuns: number): string {
  const rodada = currentRound(log);
  if (!rodada) return 'nenhuma execução registrada';
  const usados = rodada.runs.filter((r) => r.counted).length;
  const naoContadas = rodada.runs.length - usados;
  return (
    `rodada ${rodada.index}/${log.rounds.length} · ${usados}/${maxRuns} execução(ões) contada(s)` +
    (naoContadas > 0 ? ` · ${naoContadas} não contada(s) (sem teste executado)` : '')
  );
}
