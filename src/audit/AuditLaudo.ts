import type { CaseVerdict, Finding } from './FindingClassifier.js';
import type { GateReport } from './AuditGate.js';
import type { MatrixReport } from './EvidenceMatrix.js';
import type { ParsedPlan } from './TestPlanParser.js';
import { summarizeFindings } from './FindingClassifier.js';
import { renderGate } from './AuditGate.js';
import { renderMatrix, summarizeMatrix } from './EvidenceMatrix.js';

/** Marca que o harness grava no laudo que ele gera; sem ela o laudo é de outra mão e não pode ser sobrescrito em silêncio. */
export const MARCA_CONDUZIDO_POR = '`ai verify audit`';
export const MARCA_LAUDO_HARNESS = `**Conduzido por:** ${MARCA_CONDUZIDO_POR}`;

/**
 * AuditLaudo — o laudo é do ALVO, a medição é do harness.
 *
 * DIVISÃO DE TRABALHO: o harness não impõe a prosa que ele gosta; ele preenche
 * os **campos** e mantém as seções que o alvo declarou (`laudo.sections`). O
 * formato do pacote real (`## Decisão`, `## Status por etapa`, `## Portão`...)
 * continua sendo o formato dele.
 *
 * REGRA DURA: nenhum caso sai como PASS sem artefato. O laudo pode dizer
 * `BLOQUEADO-POR-DADO` e `INCONCLUSIVO` — o que ele não faz é inventar
 * aprovação.
 */

export interface LaudoInput {
  demandId: string;
  title?: string;
  /** `approved` | `approved_with_restrictions` | `changes_required` */
  decision: string;
  decisionReason: string;
  plan: ParsedPlan | null;
  veredictos: CaseVerdict[];
  findings: Finding[];
  gate: GateReport;
  matrix: MatrixReport;
  /** Linhas livres por seção (`## X` → linhas), declaradas pelo alvo. */
  sections?: Record<string, string[]>;
  /** Casos `pass` com ressalva aceita pela usuária: id → "quem em data". Ficam visíveis no laudo. */
  acceptances?: Record<string, string>;
  /** Observação final para o QA (o que falta para fechar). */
  nextSteps?: string[];
}

const ICONE: Record<string, string> = {
  pass: '✅ PASS',
  fail: '❌ FAIL',
  'bloqueado-por-dado': '⚠️ BLOQUEADO-POR-DADO',
  inconclusivo: '⏭️ INCONCLUSIVO',
};

/** Resultado legível de um caso, com a origem quando é falha. */
export function formatCaseResult(v: CaseVerdict, findings: Finding[]): string {
  if (v.finalResult === 'fail') {
    const doCaso = findings.filter((f) => v.blocking.includes(f));
    const origem = doCaso.length > 0 ? [...new Set(doCaso.map((f) => f.origin))].join('/') : 'produto';
    return `❌ FAIL (${origem})`;
  }
  return ICONE[v.finalResult] ?? v.finalResult;
}

/** Corpo default de uma seção declarada pelo alvo que o harness não mede. */
function defaultSectionBody(nome: string, input: LaudoInput): string[] {
  const n = nome.toLowerCase();

  if (/status por etapa/.test(n)) {
    return [
      '| Etapa | Status | Resumo |',
      '| :--- | :---: | :--- |',
      `| Plano de testes | ${input.plan ? '✅' : '❌'} | ${input.plan ? `${input.plan.cases.length} CT(s)` : 'ausente'} |`,
      `| Inspeção visual | ${input.matrix.gaps.length === 0 ? '✅' : '⚠️'} | ${input.matrix.totalCaptures} captura(s) |`,
      `| Portão | ${input.gate.ok ? '✅' : '❌'} | ${input.gate.ok ? 'ok' : `${input.gate.gaps.length} pendência(s)`} |`,
    ];
  }

  if (/cobertura de impacto/.test(n)) {
    const areas = input.plan?.impactAreas ?? [];
    if (areas.length === 0) return ['_Nenhuma área de impacto declarada no plano._'];
    return [
      '| Área (do impacto.md) | Resultado |',
      '| :--- | :--- |',
      ...areas.map((a) => `| \`${a}\` | conferida no resultado por requisito |`),
    ];
  }

  if (/^evidências|^evidencias/.test(n)) {
    const linhas = [
      `- ${input.matrix.totalCaptures} captura(s) em \`evidencias/\``,
      `- ${input.matrix.inspected} descrita(s) em \`inspecao.md\``,
    ];
    if (input.gate.waived.length > 0) linhas.push(`- ${input.gate.waived.length} item(ns) dispensado(s) com motivo`);
    return linhas;
  }

  if (/consumo/.test(n)) {
    return ['_Consumo não publicado pelo provedor nesta execução._'];
  }

  return ['_Seção declarada pelo alvo; preencha quando houver conteúdo._'];
}

/** Renderiza o laudo completo. */
export function buildAuditLaudo(input: LaudoInput): string {
  const l: string[] = [];
  const { plan, veredictos, findings } = input;

  l.push(`# Laudo de Auditoria — ${input.demandId}${input.title ? ` (${input.title})` : ''}`);
  l.push('');
  l.push(`**Decisão:** \`${input.decision}\``);
  l.push(`**Motivo:** ${input.decisionReason}`);
  l.push(`**Data:** ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
  l.push(`**Conduzido por:** ${MARCA_CONDUZIDO_POR}`);
  l.push('');

  l.push('## Decisão');
  l.push('');
  l.push(`\`${input.decision}\` — ${input.decisionReason}`);
  const aceitos = Object.entries(input.acceptances ?? {});
  if (aceitos.length > 0) {
    l.push('');
    l.push(`Prova com ressalva aceita pela usuária (${aceitos.length}): ${aceitos.map(([ct, quem]) => `${ct} (${quem})`).join(', ')}.`);
  }
  l.push('');

  // Seções que o ALVO declarou e não são geradas por medição: o laudo as inclui
  // mesmo vazias, para o portão conferir a estrutura. Sem isto, um alvo com 10
  // seções obrigatórias reprovaria o próprio laudo que o harness gerou.
  const geradas = new Set([
    'Decisão',
    'Resultado por requisito',
    'Inspeção visual',
    'Problemas encontrados',
    'Limitações',
    'Portão',
    'Observação para o QA',
  ]);
  const declaradas = (input.sections?.['__declaradas__'] ?? []).map((s) => s.replace(/^#+\s*/, '').trim());
  const extras = declaradas.filter((s) => !geradas.has(s));

  /** Renderiza as seções declaradas que não têm geração própria, uma vez cada. */
  let cursorExtras = 0;
  const renderExtras = (ate: string): void => {
    while (cursorExtras < extras.length && extras[cursorExtras] !== ate) {
      const nome = extras[cursorExtras];
      cursorExtras++;
      if (!nome) continue;
      const linhas = input.sections?.[nome] ?? defaultSectionBody(nome, input);
      l.push(`## ${nome}`);
      l.push('');
      for (const linha of linhas) l.push(linha);
      l.push('');
    }
  };

  // `Status por etapa` e `Cobertura de impacto` vêm antes do resultado quando
  // o alvo as declara nessa ordem.
  renderExtras('Resultado por requisito');

  l.push('## Resultado por requisito');
  l.push('');
  if (!plan || plan.cases.length === 0) {
    l.push('_Plano ausente: nenhum caso de teste declarado._');
  } else {
    l.push('| Caso | Requisito | Resultado | Observação |');
    l.push('| :--- | :--- | :--- | :--- |');
    for (const caso of plan.cases) {
      const v = veredictos.find((x) => x.id === caso.id);
      const resultado = v ? formatCaseResult(v, findings) : '⏭️ SEM RESULTADO';
      const aceito = input.acceptances?.[caso.id];
      const obs = aceito ? `prova com ressalva aceita por ${aceito}` : v?.notes.join('; ') ?? 'não executado';
      l.push(`| ${caso.id} | ${caso.requirements.join(', ') || '—'} | ${resultado} | ${obs.slice(0, 160)} |`);
    }
  }
  l.push('');

  l.push('## Inspeção visual');
  l.push('');
  l.push(renderMatrix(input.matrix));
  l.push('');

  renderExtras('Problemas encontrados');

  l.push('## Problemas encontrados');
  l.push('');
  if (findings.length === 0) {
    l.push('_Nenhum achado._');
  } else {
    l.push(`Resumo: ${summarizeFindings(findings)}`);
    l.push('');
    l.push('| # | Problema | Prioridade | Onde | Origem | Regra | Ajuste |');
    l.push('| ---: | :--- | :---: | :--- | :--- | :--- | :--- |');
    findings.forEach((f, i) => {
      l.push(
        `| ${i + 1} | ${f.title} | ${f.priority} | \`${f.where}\` | ${f.origin} | ${f.rule ?? '—'} | ${f.adjusted.join('; ') || '—'} |`,
      );
    });
  }
  l.push('');

  l.push('## Limitações');
  l.push('');
  const limitacoes = input.sections?.['Limitações'] ?? input.sections?.['Limitacoes'];
  if (limitacoes && limitacoes.length > 0) {
    for (const linha of limitacoes) l.push(linha);
  } else if (input.gate.waived.length > 0) {
    for (const w of input.gate.waived) l.push(`- n/a ${w.item}: ${w.reason}`);
  } else {
    l.push('- nenhuma limitação declarada');
  }
  l.push('');

  renderExtras('Portão');

  l.push('## Portão');
  l.push('');
  l.push('```');
  l.push(renderGate(input.gate));
  l.push('```');
  l.push('');

  l.push('## Observação para o QA');
  l.push('');
  if (input.nextSteps && input.nextSteps.length > 0) {
    input.nextSteps.forEach((s, i) => l.push(`${i + 1}. ${s}`));
  } else {
    l.push(input.gate.ok ? 'Portão ok: nada pendente.' : `Portão com ${input.gate.gaps.length} pendência(s).`);
  }

  return l.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

/** Versão curta para colar no card (rascunho — o harness não publica). */
export function buildCardSummary(input: LaudoInput): string {
  const l: string[] = [];
  l.push(`## Auditoria ${input.demandId}${input.title ? ` (${input.title})` : ''}`);
  l.push('');
  l.push(`**Decisão:** ${input.decision}`);
  l.push('');

  if (input.plan) {
    const porEstado = input.veredictos.reduce<Record<string, number>>((acc, v) => {
      acc[v.finalResult] = (acc[v.finalResult] ?? 0) + 1;
      return acc;
    }, {});
    l.push(
      `**Casos:** ${input.plan.cases.length} · ` +
        Object.entries(porEstado)
          .map(([k, n]) => `${ICONE[k] ?? k} ${n}`)
          .join(' · '),
    );
  }
  l.push(`**Achados:** ${summarizeFindings(input.findings)}`);
  l.push(`**Evidência:** ${summarizeMatrix(input.matrix)}`);
  l.push(`**Portão:** ${input.gate.ok ? '✅' : `⛔ ${input.gate.gaps.length} pendência(s)`}`);

  if (!input.gate.ok) {
    l.push('');
    l.push('Pendências:');
    for (const g of input.gate.gaps.slice(0, 8)) l.push(`- ${g.subject}: ${g.detail}`);
  }
  return l.join('\n');
}

/** Linhas para gravar em `.harness/state/<ID>.md` (seção própria). */
export function buildStateLines(input: LaudoInput): string[] {
  return [
    `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · auditoria \`${input.decision}\` · portão ${input.gate.ok ? 'ok' : 'pendente'} · ${summarizeFindings(input.findings)}`,
    `- evidência: ${summarizeMatrix(input.matrix)}`,
  ];
}
