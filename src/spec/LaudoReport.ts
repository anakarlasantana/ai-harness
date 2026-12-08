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

/** Motivo pelo qual um critério não tem artefato de prova. */
export type MissingArtifactReason = 'before-artifact-architecture' | 'needs-user' | 'unavailable';

export interface MissingArtifact {
  reason: MissingArtifactReason;
  /** Explicação objetiva do que falta. */
  detail: string;
}

/** Candidata a base de uma branch, comparada com a ponta dela. */
export interface BaseCandidate {
  ref: string;
  ahead: number;
  behind: number;
  containsTip: boolean;
  /** `null` quando os conflitos não foram avaliados. */
  conflicts: string[] | null;
}

export interface BaseBranchInfo {
  repo: string;
  branch: string;
  status: string;
  closest: string | null;
  candidates: BaseCandidate[];
}

/** Falhas de teste comparadas com uma base. */
export interface BaselineInfo {
  baseRef: string;
  introduced: string[];
  preExisting: string[];
  fixed: string[];
  error?: string;
}

/** Descreve o motivo em linguagem humana. */
export function describeReason(r: MissingArtifactReason): string {
  switch (r) {
    case 'before-artifact-architecture':
      return 'anterior à arquitetura de artefatos';
    case 'needs-user':
      return 'requer ação do usuário';
    case 'unavailable':
      return 'indisponível';
  }
}

export interface CriterionVerdict {
  criterio: KiroCriterion;
  /** `pass` | `fail` | `nao_verificado` — nunca "acho". */
  status: 'pass' | 'fail' | 'nao_verificado';
  /** Evidência que sustenta o status. */
  evidencia: string;
  /** Quando presente, o critério não tem artefato: segue `nao_verificado`, com o motivo. */
  semArtefato?: MissingArtifact;
}

export interface LaudoInput {
  demand: DemandContext;
  evidencias: EvidenceItem[];
  veredictos: CriterionVerdict[];
  /** Quem conduziu (humano ou agente). */
  conduzidoPor?: string;
  /** Pendências declaradas. */
  pendencias?: string[];
  /** Situação da base de cada branch avaliada. */
  baseBranch?: BaseBranchInfo[];
  /** Falhas de teste comparadas com a base. */
  baseline?: BaselineInfo[];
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
    const evidencia = v.semArtefato
      ? `sem artefato (${describeReason(v.semArtefato.reason)}): ${v.semArtefato.detail}`
      : v.evidencia || '—';
    l.push(`| ${v.criterio.id} | ${icone[v.status]} | ${evidencia} |`);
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

  if (input.baseBranch && input.baseBranch.length > 0) {
    l.push('## Base da branch');
    l.push('');
    for (const b of input.baseBranch) {
      l.push(`${b.repo} · ${b.branch} · status: ${b.status} · base mais próxima: ${b.closest ?? '—'}`);
      l.push('');
      l.push('| Base | À frente | Atrás | Contém a ponta | Conflitos |');
      l.push('| :--- | ---: | ---: | :---: | :--- |');
      for (const c of b.candidates) {
        const conflitos =
          c.conflicts === null ? 'não avaliado' : c.conflicts.length > 0 ? c.conflicts.join(', ') : '—';
        l.push(`| ${c.ref} | ${c.ahead} | ${c.behind} | ${c.containsTip ? 'sim' : 'não'} | ${conflitos} |`);
      }
      l.push('');
    }
  }

  if (input.baseline && input.baseline.length > 0) {
    l.push('## Falhas de teste × base');
    l.push('');
    for (const b of input.baseline) {
      l.push(
        `base ${b.baseRef}: introduzidas ${b.introduced.length}, pré-existentes ${b.preExisting.length}, corrigidas ${b.fixed.length}`,
      );
      for (const t of b.introduced) l.push(`- ${t}`);
      if (b.error) l.push(`erro: ${b.error}`);
      l.push('');
    }
  }

  // Só motivos que dependem de alguém entram aqui; 'unavailable' fica na tabela.
  const paraVoce = veredictos.filter(
    (v) => v.semArtefato?.reason === 'needs-user' || v.semArtefato?.reason === 'before-artifact-architecture',
  );
  if (paraVoce.length > 0) {
    l.push('## Pendências para você');
    l.push('');
    for (const v of paraVoce) {
      if (!v.semArtefato) continue;
      l.push(`- ${v.criterio.id}: ${v.semArtefato.detail} (${describeReason(v.semArtefato.reason)})`);
    }
    l.push('');
  }

  l.push('---');
  l.push('');
  l.push('**Limite declarado:** este laudo cobre o que é verificável por código e comando.');
  l.push('Fluxo com UI exige screenshot; comportamento com dados exige leitura do valor gravado.');
  l.push('Critério sem artefato fica `nao_verificado` — nunca é presumido.');
  l.push('Critério sem artefato não bloqueia o laudo: fica registrado com o motivo e o veredito nunca é approved.');

  return l.join('\n');
}
