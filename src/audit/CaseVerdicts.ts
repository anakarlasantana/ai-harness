import { PlanCase } from './TestPlanParser.js';
import { CaseResultEntry } from './CaseResults.js';
import { Finding } from './FindingClassifier.js';
import { coerceCaseVerdict, CaseVerdict, CaseVerdictInput } from './FindingClassifier.js';

/**
 * Constrói os vereditos dos casos a partir do plano, resultados e achados.
 * 
 * Esta função encapsula a lógica que estava em duas passagens em audit-commands.ts.
 * Ela garante que a cobertura indireta (note do executor) seja preservada mesmo
 * quando não há notas iniciais no veredito.
 */
export function buildCaseVerdicts(
  planCases: PlanCase[],
  resultados: Map<string, CaseResultEntry>,
  achados: Finding[],
): CaseVerdict[] {
  return planCases.map((c) => {
    const r = resultados.get(c.id) ?? { ct: c.id, status: 'inconclusivo' as const, note: 'sem resultado de execução registrado' };
    
    // Achados ligados a este caso específico
    const achadosDoCaso = achados.filter((f) => f.where.includes(c.id));
    
    // Monta o input com todos os dados de uma vez
    const input: CaseVerdictInput = {
      id: c.id,
      result: r?.status ?? 'inconclusivo',
      findings: achadosDoCaso,
      ...(r?.note ? { indirectCoverage: r.note } : {}),
    };
    
    return coerceCaseVerdict(input);
  });
}
