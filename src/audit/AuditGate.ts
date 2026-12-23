import { evaluateAdjacentCoverage, type TouchedSymbol } from './AdjacentCoverage.js';
import type { MatrixReport } from './EvidenceMatrix.js';
import type { ParsedPlan } from './TestPlanParser.js';

/**
 * AuditGate — o portão. Sem ele, "laudo" é um resumo com boa redação.
 *
 * As famílias de pendência vêm do portão que já funcionava no dia a dia, e
 * cada uma existe porque um laudo real passou sem ela:
 *
 *   1. **impacto**: toda área do mapa precisa de CT ou `n/a <item>: <motivo>`;
 *   2. **resultado**: todo CT do plano precisa de resultado no laudo;
 *   3. **inspeção**: toda captura precisa estar descrita (ver EvidenceMatrix);
 *   4. **temas/largura**: CT de UI em claro e escuro, e uma largura menor;
 *   5. **execução**: os specs foram executados de fato (log de execuções);
 *   6. **laudo**: as seções que o alvo declara existem, e o texto não termina
 *      perguntando algo ao usuário (auditoria que termina em pergunta não
 *      terminou).
 *
 * O escape é declarado, não implícito: `n/a <item>: <motivo>` na seção
 * `Limitações`. Item **sem** motivo continua pendência — é o que impede o
 * `n/a` de virar tapume.
 */

export type GateKind =
  | 'impact'
  | 'adjacent'
  | 'result'
  | 'inspection'
  | 'theme'
  | 'width'
  | 'execution'
  | 'section'
  | 'ends-with-question'
  | 'prose'
  | 'pixel'
  | 'card'
  | 'path'
  | 'response'
  | 'package'
  | 'weakened'
  | 'verdict'
  | 'review';


export interface GateGap {
  kind: GateKind;
  /** Item citado (`CT-007`, `GET /x`, `captura.png`, `## Portão`). */
  subject: string;
  detail: string;
  /**
   * Como corrigir: comando ou ação concreta. Sempre preenchido na saída do portão (quem
   * não trouxer o seu recebe o da família, em `GATE_FIX`). Mensagem de sensor com instrução
   * de correção é o que deixa o agente se corrigir sem humano (Böckeler, harness engineering).
   */
  fix?: string;
}

/**
 * Correção padrão de cada família. `Record<GateKind, …>`: família nova sem correção não
 * compila — é a trava, não uma lista que alguém precisa lembrar de atualizar.
 */
export const GATE_FIX: Record<GateKind, string> = {
  impact: 'rode `ai verify audit <ID> --impact` e cubra a área com CT, ou `n/a <área>: <motivo>` em Limitações',
  adjacent: 'acrescente CT de fluxo vizinho (feliz e triste) para o consumidor, ou `n/a <símbolo>: <motivo>`',
  result: 'execute o caso e registre o resultado em `resultado-ct.json` (`ai verify audit <ID> --run`)',
  inspection: 'descreva a captura em `evidencias/inspecao.md` (o que se vê e qual critério ela prova)',
  theme: 'capture o par claro/escuro do caso (`ai verify audit <ID> --visual-matrix`)',
  width: 'capture na largura exigida pelo alvo (`audit.visual.widths`)',
  execution: 'rode o plano (`ai verify audit <ID> --run`); sem execução registrada nada é prova',
  section: 'acrescente a seção ao laudo (`ai verify audit <ID> --laudo` gera todas as declaradas)',
  'ends-with-question': 'conclua o laudo: registre a decisão ou o bloqueio em vez de terminar com pergunta',
  prose: 'transforme a regra em check (`ai ops lessons capture … --prevencao-tipo teste|lint|guard`)',
  pixel: 'recapture com o tema certo aplicado e confira a região apontada na medição',
  card: 'acrescente CT para o critério do card, ou `n/a <critério>: <motivo>`',
  path: 'acrescente o caso triste da categoria ao plano, ou `n/a caminho:<categoria>: <motivo>`',
  response: 'acrescente CT com a variante na coluna `Resposta`, ou `n/a resposta:<variante>: <motivo>`',
  package: 'rode `ai verify audit <ID> --pacote` (0 crédito)',
  weakened: 'corrija a causa em vez de desligar a verificação, ou `n/a weakened:<item>: <motivo>`',
  verdict: 'reveja o laudo: a decisão tem de concordar com o veredito dos artefatos (`ai verify audit <ID> --laudo` regenera)',
  review: 'rode `ai verify audit <ID> --agentes` e trate os achados bloqueantes, ou `n/a review:<persona>: <motivo>`',
};

export interface GateInput {
  plan: ParsedPlan | null;
  /** Texto do laudo (markdown). */
  laudo: string;
  matrix: MatrixReport;
  /** Ids de CT que têm resultado registrado no laudo. */
  reportedCases: string[];
  /** Seções obrigatórias declaradas pelo alvo (`laudo.sections`). */
  requiredSections: string[];
  /** Se houve execução registrada (log de execuções / specs). */
  executed: boolean;
  /** CTs que o plano classifica como UI. */
  uiCases: string[];
  /** `n/a <item>: <motivo>` aceitos, extraídos da seção Limitações. */
  waived: { item: string; reason: string }[];
  /** Lacunas de cobertura de resposta do fluxo (regra 17 / `responseFamilies`). */
  responseGaps?: { subject: string; detail: string }[];
  /** Símbolos do diff com consumidor fora do arquivo (store, nome duplicado). */
  adjacentSymbols?: TouchedSymbol[];
  /** Tipos que o alvo cobra (`impact.adjacentCaseFor`). Vazio = não cobra. */
  adjacentCaseFor?: ('shared-state' | 'duplicate-name')[];
  /** Dívida de prosa (opcional): regra em prosa que já poderia ser check. */
  proseDebt?: {
    veredicto: 'ok' | 'divida' | 'excessiva';
    detail: string;
    examples: string[];
  };
  /**
   * Inconsistência medida no pixel (tema trocado, tema não aplicado, região
   * clara no escuro). Vem do `PixelInspector`; cada item já traz a medição.
   */
  pixelGaps?: { kind: string; subject: string; detail: string; measured: string }[];
  /**
   * Critério do card SEM CT no plano. O card é a fonte (regra 7 do AGENTS.md):
   * critério que o plano não cobre não pode desaparecer do laudo.
   */
  cardGaps?: { criterion: string; detail: string }[];
  /**
   * Larguras REAIS medidas nas capturas (px). Quando presente, a exigência de
   * largura deixa de depender só do nome do arquivo: o pixel mede 1366×768 e
   * isso vale mesmo que o nome não repita "1366". Medição vence convenção.
   */
  measuredWidths?: number[];
  /** O alvo exige o mapa de impacto antes do plano (`audit.impact.required`). */
  impactRequired?: boolean;
  /** `impacto.md` existe na pasta da demanda? */
  impactGenerated?: boolean;
  /**
   * Lacunas de caminho feliz/triste (`PathCoverage`). Cada uma pode ser
   * dispensada com `n/a caminho:<categoria>: <motivo>` — o mesmo escape das
   * outras famílias, para o `n/a` não virar tapume.
   */
  pathGaps?: { subject: string; detail: string }[];
  /**
   * Pacote de QA exigido pelo alvo (`audit.package.required`). O pacote é o que o QA
   * anexa ao card; auditoria que passa sem ele não entregou. Dispensa: `n/a pacote: <motivo>`.
   */
  packageGate?: { required: boolean; state: 'ok' | 'missing' | 'stale'; detail: string };
  /** Barra afrouxada pelo diff (`audit.weakened`). Cada item já traz `subject` dispensável. */
  weakenedGaps?: { subject: string; detail: string; fix?: string }[];
  /** Decisão do laudo × veredito derivado (`audit.decide.requireVerdictAgreement`). */
  verdictGate?: { required: boolean; agrees: boolean; detail: string };
  /** Revisão inferencial (`audit.review`): relatório ausente/velho/sem achados ou achado bloqueante. */
  reviewGaps?: { subject: string; detail: string; fix?: string }[];
}


export interface GateReport {
  ok: boolean;
  gaps: GateGap[];
  waived: { item: string; reason: string }[];
  summary: string;
}

/**
 * Extrai `n/a <item>: <motivo>` da seção de limitações.
 *
 * Motivo é obrigatório: `n/a CT-007` sem motivo **não** dispensa nada. Foi o
 * padrão usado no relatório real, e é a diferença entre dívida declarada e
 * tapume.
 */
export function parseWaivers(
  laudo: string,
  sectionName = 'Limitações',
): { item: string; reason: string }[] {
  const waivers: { item: string; reason: string }[] = [];
  let dentro = false;

  for (const linha of laudo.split('\n')) {
    const secao = /^#{1,3}\s+(?:[\d.]+\s*)?(.+)$/.exec(linha);
    if (secao?.[1]) {
      // Título numerado (`## 9. Limitações…`) tem de casar: o plano do time
      // numera as seções, e exigir prefixo exato fazia a dispensa sumir.
      dentro = secao[1].trim().toLowerCase().startsWith(sectionName.toLowerCase());
      continue;
    }
    if (!dentro) continue;

    // O item pode ter dois-pontos (`caminho:duplicidade`), então o separador é
    // o **último** `: ` seguido de motivo. Regex não-greedy partia
    // `caminho` | `duplicidade: motivo…`, e a dispensa nunca casava.
    const pos = linha.search(/\bn\/a\s+/);
    if (pos < 0) continue;

    const resto = linha.slice(pos).replace(/`/g, '').trim();
    const separador = /^n\/a\s+(.+?):\s+(.+)$/.exec(resto);
    if (separador?.[1] && separador[2] && separador[2].length >= 10) {
      waivers.push({ item: separador[1].trim(), reason: separador[2].trim() });
    }
  }

  return waivers;
}

/** O item (ou um pedaço dele) foi dispensado com motivo? */
function waivedItem(subject: string, waivers: { item: string }[]): boolean {
  const alvo = subject.toLowerCase();
  return waivers.some((w) => {
    const item = w.item.toLowerCase();
    return alvo === item || alvo.includes(item) || item.includes(alvo);
  });
}

/** Verifica se o laudo termina perguntando algo (auditoria que não terminou). */
export function endsWithQuestion(laudo: string): string | null {
  const ultimas = laudo
    .trim()
    .split('\n')
    .slice(-4)
    .join('\n')
    .toLowerCase();
  const m =
    /\b(quer que eu|deseja que eu|posso prosseguir|posso continuar|devo prosseguir|quer que)\b/.exec(ultimas);
  return m?.[0] ?? null;
}

/** Avalia o portão. */
export function evaluateGate(input: GateInput): GateReport {
  const gaps: GateGap[] = [];

  // 1. impacto: cada área do plano precisa de CT ou n/a com motivo
  if (input.plan) {
    if (input.plan.impactAreas.length === 0) {
      gaps.push({ kind: 'impact', subject: 'Mapa de impacto', detail: 'plano sem área de impacto listada' });
    }
    for (const area of input.plan.impactAreas) {
      if (waivedItem(area, input.waived)) continue;
      if (!input.laudo.includes(area)) {
        gaps.push({
          kind: 'impact',
          subject: area,
          detail: 'área de impacto sem CT nem `n/a <item>: <motivo>` na seção Limitações',
        });
      }
    }
  } else {
    gaps.push({ kind: 'impact', subject: 'plano', detail: 'plano de testes ausente ou ilegível' });
  }

  // 1b. fluxo vizinho: símbolo compartilhado sem CT é regressão esperando acontecer.
  // Só cobra o que o alvo declarou em `impact.adjacentCaseFor` (default: nada).
  if (input.plan && (input.adjacentCaseFor ?? []).length > 0) {
    const casos = input.plan.cases.map((c) => ({ id: c.id, text: c.title ?? '' }));
    gaps.push(
      ...evaluateAdjacentCoverage({
        symbols: input.adjacentSymbols ?? [],
        cases: casos,
        requiredFor: input.adjacentCaseFor ?? [],
        waived: input.waived,
      }),
    );
  }

  // 2. resultado por CT
  if (input.plan) {
    for (const caso of input.plan.cases) {
      if (waivedItem(caso.id, input.waived)) continue;
      if (!input.reportedCases.includes(caso.id)) {
        gaps.push({ kind: 'result', subject: caso.id, detail: 'caso do plano sem resultado no laudo' });
      }
    }
  }

  // 3/4. inspeção, temas e largura vêm da matriz de evidência
  for (const g of input.matrix.gaps) {
    const dispensado = waivedItem(g.subject, input.waived) || (g.kind === 'width-missing' && waivedItem('largura', input.waived));
    if (dispensado) continue;

    // Largura medida pelo pixel vence a convenção do nome: se o `PixelInspector`
    // leu uma imagem 1366×768, a exigência está cumprida mesmo sem "1366" no nome.
    if (g.kind === 'width-missing' && input.measuredWidths && input.measuredWidths.length > 0) {
      const alvo = Number((/(\d+)/.exec(g.subject) ?? [])[1]);
      if (Number.isFinite(alvo) && input.measuredWidths.some((w) => Math.abs(w - alvo) <= 2)) continue;
    }

    switch (g.kind) {
      case 'not-inspected':
      case 'short-description':
      case 'empty-file':
      case 'capture-missing':
        gaps.push({ kind: 'inspection', subject: g.subject, detail: g.detail });
        break;
      case 'theme-missing':
        gaps.push({ kind: 'theme', subject: g.subject, detail: g.detail });
        break;
      case 'width-missing':
        gaps.push({ kind: 'width', subject: g.subject, detail: g.detail });
        break;
    }
  }

  // 5. execução registrada
  if (input.uiCases.length > 0 && !input.executed) {
    gaps.push({
      kind: 'execution',
      subject: 'execucoes.log',
      detail: 'nenhuma execução registrada: os specs não foram rodados pelo comando declarado',
    });
  }

  // 6. seções e forma
  for (const secao of input.requiredSections) {
    const titulo = secao.replace(/^#+\s*/, '').trim();
    const re = new RegExp(`^#{1,3}\\s*${titulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'im');
    if (!re.test(input.laudo)) {
      gaps.push({ kind: 'section', subject: secao, detail: 'seção obrigatória ausente no laudo' });
    }
  }

  const pergunta = endsWithQuestion(input.laudo);
  if (pergunta) {
    gaps.push({
      kind: 'ends-with-question',
      subject: pergunta,
      detail: 'laudo termina perguntando ao usuário: conclua o trabalho ou registre o bloqueio',
    });
  }

  // 7. prosa: regra que já poderia ser check é dívida declarada, não invisível.
  //    Só entra como pendência quando o alvo declara o teto (prose.maxDebt);
  //    sem declaração, é registrado no relatório sem bloquear.
  if (input.proseDebt && input.proseDebt.veredicto === 'excessiva') {
    gaps.push({
      kind: 'prose',
      subject: 'regras em prosa',
      detail: `${input.proseDebt.detail} — converta em check (Tan 2:58) ou declare \`prose.maxDebt\``,
    });
  }

  // 8. pixel: inconsistência MEDIDA na imagem. Diferente do veredito visual
  //    (que é de quem olha), aqui é dado: o nome diz escuro e a imagem é clara.
  for (const p of input.pixelGaps ?? []) {
    if (waivedItem(p.subject, input.waived)) continue;
    gaps.push({ kind: 'pixel', subject: p.subject, detail: `${p.detail} (${p.measured})` });
  }

  // 9. card: critério da fonte sem CT no plano. O card manda (AGENTS §10 r.7);
  //    critério não coberto é pendência, não silêncio.
  for (const c of input.cardGaps ?? []) {
    if (waivedItem(c.criterion, input.waived)) continue;
    gaps.push({ kind: 'card', subject: c.criterion, detail: c.detail });
  }

  // 10. mapa de impacto: sem ele o plano não tem como cobrir "o que quebrou em
  //     volta". `impactRequired` vem do contrato (`audit.impact.required`).
  if (input.impactRequired && !input.impactGenerated) {
    gaps.push({
      kind: 'impact',
      subject: 'impacto.md',
      detail: 'mapa de impacto não gerado (`ai verify audit <ID> --impact` é pré-requisito do plano)',
    });
  }

  // 11. caminho feliz × triste (ADR 0001). O plano pode citar o requisito e
  //     ainda assim só testar o caminho em que tudo dá certo — foi o defeito
  //     estrutural dos planos feitos depois do código. Dispensa idem: `n/a
  //     caminho:<categoria>: <motivo>`.
  for (const p of input.pathGaps ?? []) {
    if (waivedItem(p.subject, input.waived)) continue;
    gaps.push({ kind: 'path', subject: p.subject, detail: p.detail });
  }

  // 12. cobertura de respostas do fluxo (regra 17 / partição de equivalência).
  //     O gate de feliz/triste mede existência; este mede as OPÇÕES de resposta.
  //     Variante exigida por `audit.plan.responseFamilies` sem CT na coluna
  //     `Resposta` é pendência. Dispensa: `n/a resposta:<variante>: <motivo>`.
  for (const r of input.responseGaps ?? []) {
    if (waivedItem(r.subject, input.waived)) continue;
    gaps.push({ kind: 'response', subject: r.subject, detail: r.detail });
  }

  // 13. pacote de QA: presente e em dia com as evidências, quando o alvo exige.
  const pacote = input.packageGate;
  if (pacote?.required && pacote.state !== 'ok' && !waivedItem('pacote', input.waived)) {
    gaps.push({ kind: 'package', subject: 'pacote de QA', detail: pacote.detail });
  }

  // 14. barra afrouxada: o diff não pode desligar o que reprova.
  for (const w of input.weakenedGaps ?? []) {
    if (waivedItem(w.subject, input.waived)) continue;
    gaps.push({ kind: 'weakened', subject: w.subject, detail: w.detail, fix: w.fix });
  }

  // 15. veredito: o laudo não pode dizer uma coisa e os artefatos outra.
  const veredito = input.verdictGate;
  if (veredito?.required && !veredito.agrees && !waivedItem('veredito', input.waived)) {
    gaps.push({ kind: 'verdict', subject: 'veredito', detail: veredito.detail });
  }

  // 16. revisão inferencial: só prioridade bloqueante; não substitui os computacionais.
  for (const r of input.reviewGaps ?? []) {
    if (waivedItem(r.subject, input.waived)) continue;
    gaps.push({ kind: 'review', subject: r.subject, detail: r.detail, fix: r.fix });
  }

  for (const g of gaps) g.fix ??= GATE_FIX[g.kind];

  return {
    ok: gaps.length === 0,
    gaps,
    waived: input.waived,
    summary:
      gaps.length === 0
        ? `portão ok (${input.plan?.cases.length ?? 0} CTs, ${input.matrix.totalCaptures} capturas inspecionadas)`
        : `portão NÃO passou (${gaps.length} pendência(s))`,
  };
}

/** Renderiza o resultado do portão para colar no laudo. */
export function renderGate(report: GateReport): string {
  const l: string[] = [];
  l.push(report.ok ? `✅ auditoria: ${report.summary}` : `⛔ auditoria: ${report.summary}`);
  for (const g of report.gaps) {
    l.push(`  - [${g.kind}] ${g.subject}: ${g.detail}`);
    l.push(`      → como corrigir: ${g.fix ?? GATE_FIX[g.kind]}`);
  }
  if (report.waived.length > 0) {
    l.push('');
    l.push(`  ${report.waived.length} item(ns) dispensado(s) com motivo (n/a):`);
    for (const w of report.waived.slice(0, 10)) l.push(`    - ${w.item}: ${w.reason.slice(0, 80)}`);
  }
  return l.join('\n');
}
