import type { ParsedPlan, PlanCase } from './TestPlanParser.js';

/**
 * PathCoverage — mede o que o plano cobre de caminho feliz e triste.
 *
 * FUNDAMENTO (ADR 0001, docs/adr/0001-plano-de-teste-na-criacao-da-spec.md):
 * - Lauren Tan, 2:58 — correção vira check determinístico, não linha em prosa.
 *   Um plano de teste que ninguém mede é prosa (camada 3 da pirâmide).
 * - Böckeler (harness engineering) — o plano é *guide* (feedforward) e precisa
 *   de *sensor* computacional que o cobre depois.
 * - Anthropic — human review continua crucial; por isso este módulo prova
 *   EXISTÊNCIA de cobertura, não a qualidade do caso.
 *
 * CUSTO: zero crédito de modelo. Só regex e tabela, como o `TestPlanParser`.
 *
 * O QUE ELE NÃO FAZ: não julga se o CT triste é bom, não lê o card, não roda
 * nada. Responde uma pergunta binária: "o plano declarou os caminhos que o alvo
 * exige?".
 */

/** Categorias de caminho triste que o alvo pode exigir. */
export type SadCategory =
  | 'permissao'
  | 'dado-invalido'
  | 'duplicidade'
  | 'nao-encontrado'
  | 'erro-api'
  | 'vazio';

/** Todas as categorias conhecidas, na ordem em que o relatório as apresenta. */
export const SAD_CATEGORIES: SadCategory[] = [
  'permissao',
  'dado-invalido',
  'duplicidade',
  'nao-encontrado',
  'erro-api',
  'vazio',
];

/**
 * Como reconhecer cada categoria no texto do caso.
 *
 * Casa pelo `id + título + requisito + tipo + caminho + perfil` do próprio
 * caso. É heurística declarada e auditável: se o time escrever "sem permissão"
 * o regex pega; se escrever só "CT-010", não pega — e o relatório mostra o que
 * faltou, o que é melhor que aprovar por omissão.
 */
const SAD_PATTERNS: Record<SadCategory, RegExp> = {
  permissao: /permiss|403|401|n[ãa]o autoriz|unauthorized|forbidden|sem acesso|leitor|an[ôo]nimo|sem-?perfil/i,
  'dado-invalido': /inv[áa]lid|obrigat[óo]ri|valida[çc][ãa]o|\b400\b|em branco|limite|tipo errado/i,
  duplicidade: /duplicad|duplicidade|j[áa] existe|conflito|\b409\b/i,
  'nao-encontrado': /inexistente|\b404\b|not found|n[ãa]o encontrad/i,
  'erro-api': /\b5\d\d\b|erro (gen[ée]ric|de api|do servidor)|falha de (api|servidor)|timeout|indispon[íi]vel/i,
  vazio: /\bvazi[oa]\b|nenhum (resultado|registro|capacidade|item)|estado vazio|empty/i,
};

export interface PathGap {
  kind: 'path';
  /** Identificador curto do que falta (`caminho:triste`, `caminho:permissao`). */
  subject: string;
  detail: string;
}

export interface PathCoverageReport {
  feliz: string[];
  triste: string[];
  regressao: string[];
  /** Casos sem caminho declarado (plano legado ou célula não reconhecida). */
  semCaminho: string[];
  /** Categorias tristes exigidas e as encontradas. */
  categorias: { categoria: SadCategory; casos: string[]; coberta: boolean; exigida: boolean }[];
  gaps: PathGap[];
  warnings: string[];
  /** O plano declara a coluna Caminho? */
  hasPathColumn: boolean;
}

export interface PathCoverageRequirement {
  /** Cobrar feliz + triste quando o plano tem casos executáveis (default false). */
  requirePathCoverage: boolean;
  /** Categorias tristes obrigatórias. */
  requiredSadPaths: SadCategory[];
  /** Critérios esperados (`AC-1`, `CA-2` …). Vazio = não confere por critério. */
  criteria: (string | { id: string; texto: string })[];
  /**
   * Dispensas declaradas (`n/a caminho:<categoria>: <motivo>`), do plano ou do
   * laudo. Sem isto o autor teria de duplicar a dispensa em dois arquivos.
   */
  waived?: { item: string; reason: string }[];
}

/**
 * Critérios cujo texto declara **proibição** ("não exibir", "não permitir").
 *
 * Eles não pedem caso "feliz": a prova deles é o caso triste (o caminho em que
 * o bloqueio acontece). Exigir um CT feliz para "não deve aparecer" produz um
 * caso artificial e esconde a cobertura real.
 */
export function isNegativeCriterion(texto: string): boolean {
  return /\bn[ãa]o\s+(exibir|exibe|permitir|permite|exibir|mostrar|mostra|habilitar|habilita|deve|dever[áa]|pode|pod[ea]|aparece|aparecer|aplica)|somente\s+leitura|sem\s+(acesso|permiss)/i.test(
    texto,
  );
}

/** Texto onde a categoria é procurada: o caso inteiro, não só o título. */
function searchable(c: PlanCase): string {
  return [c.id, c.title, c.requirements.join(' '), c.rawType, c.rawPath ?? '', c.profile ?? '']
    .join(' ')
    .toLowerCase();
}

/** Normaliza o id do critério para comparar `AC1`, `AC-1` e `ac-1`. */
export function normalizeCriterion(id: string): string {
  return id.toUpperCase().replace(/^(AC|CA|RN)-?/, '$1-');
}

/**
 * Dispensa declarada casa o item? Mesma semântica do `AuditGate`: exato,
 * contido ou contendo, sem caixa. `n/a caminho:duplicidade: <motivo>` dispensa
 * `caminho:duplicidade`.
 */
export function waivedItem(subject: string, waivers: { item: string }[]): boolean {
  const alvo = subject.toLowerCase();
  return waivers.some((w) => {
    const item = w.item.toLowerCase();
    return alvo === item || alvo.includes(item) || item.includes(alvo);
  });
}

/** Um relatório sem casos e sem lacuna (para quando não há plano). */
export function emptyPathCoverage(hasPathColumn = false): PathCoverageReport {
  return {
    feliz: [],
    triste: [],
    regressao: [],
    semCaminho: [],
    categorias: [],
    gaps: [],
    warnings: [],
    hasPathColumn,
  };
}

/**
 * Mede a cobertura de caminho.
 *
 * `plan = null` (sem plano) não gera lacuna de caminho: quem cobra plano
 * ausente é o `AuditGate` (família `impact`). Duplicar a pendência aqui faria
 * o mesmo defeito aparecer duas vezes no portão.
 */
export function evaluatePathCoverage(
  plan: ParsedPlan | null,
  rule: Partial<PathCoverageRequirement> = {},
): PathCoverageReport {
  const req: PathCoverageRequirement = {
    requirePathCoverage: rule.requirePathCoverage ?? false,
    requiredSadPaths: rule.requiredSadPaths ?? [],
    criteria: rule.criteria ?? [],
    // Sem esta linha o `waived` morria na porta: a dispensa era lida do plano
    // e ignorada na avaliação — o autor via a pendência mesmo tendo dispensado.
    waived: rule.waived ?? [],
  };

  if (!plan) return emptyPathCoverage();

  const feliz = plan.cases.filter((c) => c.path === 'feliz').map((c) => c.id);
  const triste = plan.cases.filter((c) => c.path === 'triste').map((c) => c.id);
  const regressao = plan.cases.filter((c) => c.path === 'regressao').map((c) => c.id);
  const semCaminho = plan.cases.filter((c) => c.path === undefined).map((c) => c.id);

  const casosTristes = plan.cases.filter((c) => c.path === 'triste');
  const categorias = SAD_CATEGORIES.map((categoria) => {
    const casos = casosTristes
      .filter((c) => SAD_PATTERNS[categoria].test(searchable(c)))
      .map((c) => c.id);
    return {
      categoria,
      casos,
      coberta: casos.length > 0,
      exigida: req.requiredSadPaths.includes(categoria),
    };
  });

  const gaps: PathGap[] = [];
  const warnings: string[] = [];

  // Plano legado não declara caminho: medir seria inventar. Avisa e segue —
  // quem quiser cobrar liga `requirePathCoverage` no alvo, e aí a coluna
  // ausente vira pendência explícita (abaixo).
  if (!plan.hasPathColumn && plan.cases.length > 0) {
    warnings.push('plano sem coluna "Caminho": cobertura feliz/triste não medida');
  }

  // Plano ilegível (nenhum CT reconhecido) não entra aqui: quem reprova é o
  // `errors` do parser. Acusar 5 categorias tristes de um arquivo que o parser
  // não entendeu é falso positivo — e falso positivo treina a ignorar o sensor.
  if (plan.cases.length === 0) {
    warnings.push('plano sem caso reconhecido: cobertura de caminho não medida');
    return { feliz, triste, regressao, semCaminho, categorias, gaps, warnings, hasPathColumn: plan.hasPathColumn };
  }

  const executavel = plan.cases.some((c) => c.type === 'api' || c.type === 'ui');

  if (req.requirePathCoverage && plan.hasPathColumn) {
    if (executavel && feliz.length === 0 && !waivedItem('caminho:feliz', req.waived ?? [])) {
      gaps.push({
        kind: 'path',
        subject: 'caminho:feliz',
        detail: 'nenhum caso de caminho feliz — o requisito não tem prova de sucesso declarada',
      });
    }
    if (executavel && triste.length === 0 && !waivedItem('caminho:triste', req.waived ?? [])) {
      gaps.push({
        kind: 'path',
        subject: 'caminho:triste',
        detail: 'nenhum caso de caminho triste — o defeito que chega ao cliente mora aqui',
      });
    }

    for (const c of categorias) {
      if (!c.exigida || c.coberta) continue;
      if (waivedItem(`caminho:${c.categoria}`, req.waived ?? [])) continue;
      gaps.push({
        kind: 'path',
        subject: `caminho:${c.categoria}`,
        detail: `nenhum caso triste cobre "${c.categoria}" (declare um CT triste ou \`n/a caminho:${c.categoria}: <motivo>\`)`,
      });
    }

    // Critério do card/spec sem nenhum caso feliz = requisito sem prova de
    // sucesso. O card é a fonte (AGENTS §10 regra 7); aqui só se mede presença.
    //
    // EXCEÇÃO: critério de proibição ("não deve exibir") é provado pelo caso
    // triste — exigir CT feliz para ele inventa um caso que não existe.
    if (req.criteria.length > 0) {
      const cobertos = new Set(
        plan.cases.filter((c) => c.path === 'feliz').flatMap((c) => c.requirements.map(normalizeCriterion)),
      );
      for (const criterio of req.criteria) {
        const bruto = typeof criterio === 'string' ? { id: criterio, texto: '' } : criterio;
        const id = normalizeCriterion(bruto.id);
        if (cobertos.has(id)) continue;
        if (isNegativeCriterion(bruto.texto)) continue;
        if (waivedItem(`caminho:${id}`, req.waived ?? [])) continue;
        gaps.push({
          kind: 'path',
          subject: `caminho:${id}`,
          detail: `critério ${id} sem caso de caminho feliz`,
        });
      }
    }
  }

  return { feliz, triste, regressao, semCaminho, categorias, gaps, warnings, hasPathColumn: plan.hasPathColumn };
}

/** Renderização para o CLI (mesmo estilo de `renderGate`). */
export function renderPathCoverage(report: PathCoverageReport): string {
  const linhas: string[] = [];
  linhas.push('');
  linhas.push('── Cobertura de caminho');
  linhas.push(
    `   feliz ${report.feliz.length} · triste ${report.triste.length} · regressão ${report.regressao.length}` +
      (report.semCaminho.length > 0 ? ` · sem caminho ${report.semCaminho.length}` : ''),
  );

  for (const c of report.categorias) {
    if (!c.exigida && !c.coberta) continue;
    const marca = c.coberta ? '✓' : '✗';
    const exigida = c.exigida ? '' : ' (opcional)';
    linhas.push(`  ${marca} ${c.categoria}${exigida}${c.casos.length > 0 ? ` → ${c.casos.join(', ')}` : ''}`);
  }

  for (const g of report.gaps) linhas.push(`  ✗ ${g.subject}: ${g.detail}`);
  for (const w of report.warnings) linhas.push(`  ! ${w}`);

  linhas.push('');
  return linhas.join('\n');
}

/** Uma linha para o laudo/resumo do card. */
export function summarizePathCoverage(report: PathCoverageReport): string {
  // Plano legado não tem coluna: dizer "ok" seria afirmar cobertura que não foi
  // medida. O relatório diz "não medida" — é o que o arquivo prova.
  const situacao = !report.hasPathColumn
    ? 'não medida (plano sem coluna Caminho)'
    : report.gaps.length > 0
      ? `${report.gaps.length} lacuna(s)`
      : 'ok';

  return (
    `caminho: feliz ${report.feliz.length} · triste ${report.triste.length} · regressão ${report.regressao.length}` +
    (report.semCaminho.length > 0 ? ` · sem caminho ${report.semCaminho.length}` : '') +
    ` · ${situacao}`
  );
}

/**
 * Critérios declarados em um `requisito.md` (`CA-1`, `AC-3`…), para conferir
 * se cada um tem caso feliz. Lê o texto do requisito; não chama modelo.
 */
export function criteriaFromRequirement(requisito: string): string[] {
  const ids = new Set<string>();
  for (const m of requisito.matchAll(/^-?\s*\*?\*?(CA-\d+|AC-?\d+)\*?\*?\s*[—–-]/gm)) {
    if (m[1]) ids.add(normalizeCriterion(m[1]));
  }
  return [...ids];
}
