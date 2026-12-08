/**
 * FindingClassifier — transforma observação em achado coerente.
 *
 * Por que existe: um laudo em que "INCONCLUSIVO" convive com "P0" decide por
 * acidente. A coerção aqui é explícita e determinística:
 *
 *   - `produto` com P0/P1 **não pode** ficar `INCONCLUSIVO` (se há bug que
 *     bloqueia, o veredito é do produto, não da cobertura);
 *   - `teste`/`ambiente` nunca rebaixam prioridade do produto — viram P3;
 *   - `dado` (massa ausente) é `BLOQUEADO-POR-DADO`, nunca FAIL;
 *   - achado sem prioridade assume P2 (o meio) e diz que assumiu.
 *
 * Fundamento (Lauren Tan): "do not hide failures" corta nos dois sentidos —
 * não esconder o bug atrás de "inconclusivo", nem esconder a falta de cobertura
 * atrás de um "aprovado".
 */

export type FindingOrigin = 'produto' | 'teste' | 'ambiente' | 'dado';
export type FindingPriority = 'P0' | 'P1' | 'P2' | 'P3' | 'n/a';
export type CaseResult = 'pass' | 'fail' | 'bloqueado-por-dado' | 'inconclusivo';

export interface RawFinding {
  /** Texto do problema. */
  title: string;
  /** Onde (arquivo:linha ou CT). */
  where: string;
  /** Origem declarada; ausente = `produto`. */
  origin?: FindingOrigin;
  /** Prioridade declarada; ausente = derivada da origem. */
  priority?: FindingPriority;
  /** Regra/origem exigida pelo alvo (ex.: "dark mode obrigatório"). */
  rule?: string;
}

export interface Finding extends RawFinding {
  origin: FindingOrigin;
  priority: FindingPriority;
  /** Ajustes aplicados (vão para o laudo; nada é silencioso). */
  adjusted: string[];
}

/**
 * Prioridade default por origem.
 *
 * `teste` e `ambiente` não são defeito do produto: P3 é o teto — e se o autor
 * declarou P0 num problema de teste, o classificador rebaixa e explica.
 */
export function defaultPriority(origin: FindingOrigin): FindingPriority {
  switch (origin) {
    case 'produto':
      return 'P2';
    case 'dado':
      return 'n/a';
    default:
      return 'P3';
  }
}

/** Classifica um achado, registrando cada ajuste feito. */
export function classifyFinding(raw: RawFinding): Finding {
  const origin = raw.origin ?? 'produto';
  const adjusted: string[] = [];

  let priority = raw.priority ?? defaultPriority(origin);
  if (!raw.priority) adjusted.push(`prioridade assumida ${priority} (não declarada, origem ${origin})`);

  // Problema de teste/ambiente não é bug de produto: nunca P0/P1.
  if ((origin === 'teste' || origin === 'ambiente') && (priority === 'P0' || priority === 'P1')) {
    adjusted.push(`${priority} declarado para origem ${origin} rebaixado para P3: não é defeito do produto`);
    priority = 'P3';
  }

  // Massa ausente não é achado de produto.
  if (origin === 'dado' && priority !== 'n/a') {
    adjusted.push(`origem dado força prioridade n/a (era ${priority}): falta massa, não qualidade`);
    priority = 'n/a';
  }

  return { ...raw, origin, priority, adjusted };
}

export interface CaseVerdictInput {
  id: string;
  result: CaseResult;
  /** Achados ligados a este caso. */
  findings: Finding[];
  /** Cobertura indireta declarada (quando o caso não rodou). */
  indirectCoverage?: string;
}

export interface CaseVerdict {
  id: string;
  result: CaseResult;
  /** Resultado após coerção (pode mudar de inconclusivo para fail). */
  finalResult: CaseResult;
  /** Achados P0/P1 ligados. */
  blocking: Finding[];
  notes: string[];
}

/**
 * Coage o resultado do caso com os achados dele.
 *
 * A regra que o relatório real exigia: se existe P0/P1 ligado ao caso, o
 * resultado **não** pode continuar `INCONCLUSIVO` — é falha. E `pass` com P0/P1
 * ligado também não se sustenta.
 */
export function coerceCaseVerdict(input: CaseVerdictInput): CaseVerdict {
  const blocking = input.findings.filter((f) => f.priority === 'P0' || f.priority === 'P1');
  const notes: string[] = [];
  let finalResult = input.result;

  if (finalResult === 'inconclusivo' && blocking.length > 0) {
    finalResult = 'fail';
    notes.push(`${blocking.length} achado(s) P0/P1 no caso: "inconclusivo" não se sustenta — tratado como fail`);
  }

  if (finalResult === 'inconclusivo' && !input.indirectCoverage) {
    notes.push('inconclusivo sem cobertura indireta declarada: entra em Limitações como dívida');
  }

  if (finalResult === 'pass' && blocking.length > 0) {
    finalResult = 'fail';
    notes.push(`${blocking.length} achado(s) P0/P1 com resultado pass: pass não se sustenta`);
  }

  return { id: input.id, result: input.result, finalResult, blocking, notes };
}

/** Decisão do laudo, com a política declarada pelo alvo. */
export function decideAudit(
  veredictos: CaseVerdict[],
  findings: Finding[],
  rule: { blockedPriorities: string[]; unverifiedBlocksApproval: boolean },
): { decision: 'approved' | 'approved_with_restrictions' | 'changes_required'; reason: string } {
  const bloqueantes = findings.filter((f) => rule.blockedPriorities.includes(f.priority));
  const falhas = veredictos.filter((v) => v.finalResult === 'fail');
  const naoPass = veredictos.filter((v) => v.finalResult !== 'pass');

  if (bloqueantes.length > 0 || falhas.length > 0) {
    const partes: string[] = [];
    if (bloqueantes.length > 0) partes.push(`${bloqueantes.length} achado(s) ${rule.blockedPriorities.join('/')}`);
    if (falhas.length > 0) partes.push(`${falhas.length} caso(s) com falha`);
    return { decision: 'changes_required', reason: partes.join(' + ') };
  }

  if (naoPass.length > 0 && rule.unverifiedBlocksApproval) {
    const tipos = [...new Set(naoPass.map((v) => v.finalResult))].join(', ');
    return {
      decision: 'approved_with_restrictions',
      reason: `${naoPass.length} caso(s) sem pass pleno (${tipos}) — cobertura declarada, não presumida`,
    };
  }

  return { decision: 'approved', reason: 'todos os casos pass e nenhum achado bloqueante' };
}

/** Resumo de achados para o laudo: contagem por prioridade. */
export function summarizeFindings(findings: Finding[]): string {
  if (findings.length === 0) return 'nenhum achado';
  const porPrioridade = findings.reduce<Record<string, number>>((acc, f) => {
    acc[f.priority] = (acc[f.priority] ?? 0) + 1;
    return acc;
  }, {});
  return Object.entries(porPrioridade)
    .sort()
    .map(([p, n]) => `${p} ${n}`)
    .join(' · ');
}
