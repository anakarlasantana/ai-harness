import type { EvidenceItem } from '../engine/EvidenceCollector.js';
import type { KiroCriterion } from './KiroSpec.js';
import type { DemandContext } from './DemandContext.js';

/**
 * LaudoReport — o artefato durável da validação.
 *
 * Estrutura exigida pelo time (.kiro/steering/audit-rules.md): decisão final,
 * tabela de critérios com evidência, e pendências. A diferença é que cada linha
 * aponta para um artefato produzido pelo EvidenceCollector — não para uma
 * impressão do agente.
 */

export type AuditDecision = 'approved' | 'approved_with_restrictions' | 'changes_required';

export interface CriterionVerdict {
  criterio: KiroCriterion;
  /** `pass` | `fail` | `nao_verificado` — nunca "acho". */
  status: 'pass' | 'fail' | 'nao_verificado';
  /** Evidência que sustenta o status. */
  evidencia: string;
}

export interface LaudoInput {
  demand: DemandContext;
  evidencias: EvidenceItem[];
  veredictos: CriterionVerdict[];
  /** Quem conduziu (humano ou agente). */
  conduzidoPor?: string;
  /** Pendências declaradas. */
  pendencias?: string[];
}

/** Regra de decisão: nenhum `fail` e nenhum critério sem verificação → approved. */
export function decide(veredictos: CriterionVerdict[]): AuditDecision {
  const falhas = veredictos.filter((v) => v.status === 'fail').length;
  const naoVerificados = veredictos.filter((v) => v.status === 'nao_verificado').length;

  if (falhas > 0) return 'changes_required';
  if (naoVerificados > 0) return 'approved_with_restrictions';
  return 'approved';
}

export function buildLaudo(input: LaudoInput): string {
  const { demand, evidencias, veredictos } = input;
  const decisao = decide(veredictos);
  const icone = { pass: '✅', fail: '❌', nao_verificado: '⚠️' } as const;
  const l: string[] = [];

  l.push(`# Laudo — ${demand.type} #${demand.workItemId ?? ''}`.trim());
  l.push('');
  if (demand.title) l.push(`**Título:** ${demand.title}`);
  l.push(`**Decisão:** \`${decisao}\``);
  l.push(`**Área:** ${demand.areaPath ?? '-'} · **Sprint:** ${demand.iterationPath ?? '-'}`);
  l.push(`**Data:** ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
  if (input.conduzidoPor) l.push(`**Conduzido por:** ${input.conduzidoPor}`);
  l.push('');

  l.push('## 1. Critérios de aceite');
  l.push('');
  l.push('| Critério | Status | Evidência |');
  l.push('| :--- | :---: | :--- |');
  for (const v of veredictos) {
    l.push(`| ${v.criterio.id} | ${icone[v.status]} | ${v.evidencia || '—'} |`);
  }
  l.push('');

  l.push('## 2. Evidências coletadas');
  l.push('');
  for (const e of evidencias) {
    const marca = e.ok === undefined ? '·' : e.ok ? '✅' : '❌';
    l.push(`### ${marca} ${e.prova}`);
    if (e.command) l.push(`\`${e.command}\`${e.durationMs ? ` — ${(e.durationMs / 1000).toFixed(1)}s` : ''}`);
    l.push('');
    l.push('```');
    l.push(e.content.slice(0, 1_500));
    l.push('```');
    l.push('');
  }

  if (input.pendencias && input.pendencias.length > 0) {
    l.push('## 3. Pendências');
    l.push('');
    for (const p of input.pendencias) l.push(`- ${p}`);
    l.push('');
  }

  l.push('---');
  l.push('');
  l.push('**Limite declarado:** este laudo cobre o que é verificável por código e comando.');
  l.push('Fluxo com UI exige screenshot; comportamento com dados exige leitura do valor gravado.');
  l.push('Critério sem artefato fica `nao_verificado` — nunca é presumido.');

  return l.join('\n');
}
