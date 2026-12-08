/**
 * TestPlanParser — lê o plano de testes do alvo e mede o que ele cobre.
 *
 * PROBLEMA QUE RESOLVE: o portão só consegue exigir "cada CT tem resultado" se
 * souber QUAIS CTs existem, de qual requisito cada um vem e se há UI no meio.
 * Enquanto isso é prosa, o portão vira leitura humana — e leitura humana de
 * 25 linhas de tabela é onde o `n/a` some.
 *
 * O formato é do ALVO (o harness não impõe colunas): o que ele exige é que a
 * tabela exista, que o id do CT case com `plan.ctIdPattern` e que a coluna
 * `Requisito` cite o critério. O resto é conteúdo do alvo.
 */

export type PlanCaseType = 'api' | 'ui' | 'estatico' | 'outro';

export interface PlanCase {
  /** `CT-001` */
  id: string;
  /** Título do caso (o que ele prova). */
  title: string;
  /** Requisitos/critérios citados (`AC3, AC4`, `R2`, `CA-1.1`). */
  requirements: string[];
  /** Tipo normalizado a partir do texto da coluna Tipo. */
  type: PlanCaseType;
  /** Texto original da coluna Tipo (para o relatório). */
  rawType: string;
  /** Módulo (quando a coluna existir). */
  module?: string;
  /** Prioridade declarada (quando a coluna existir). */
  priority?: string;
  /** Tema/largura declarados no caso (claro/escuro/1366). */
  themes: string[];
}

export interface ParsedPlan {
  cases: PlanCase[];
  /** Seções `## ...` encontradas — o portão confere as obrigatórias. */
  sections: string[];
  /** Áreas de impacto citadas (`| \`X\` | ... |`), uma por linha. */
  impactAreas: string[];
  /** Problema de formato que impede a medição. */
  errors: string[];
  /** Avisos que não impedem, mas o autor deve saber. */
  warnings: string[];
}

/** Normaliza o texto da coluna Tipo em algo comparável. */
export function normalizeCaseType(raw: string): PlanCaseType {
  const t = raw.toLowerCase();
  if (/\best[áa]tic/.test(t)) return 'estatico';
  if (/\bapi\b/.test(t)) return 'api';
  if (/\bui\b|\bbrowser\b|\btela\b/.test(t)) return 'ui';
  return 'outro';
}

/** Divide uma linha de tabela markdown em células (respeitando `\|`). */
export function splitRow(row: string): string[] {
  const semPipes = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const celulas: string[] = [];
  let atual = '';
  for (let i = 0; i < semPipes.length; i++) {
    const c = semPipes[i];
    if (c === '\\' && semPipes[i + 1] === '|') {
      atual += '|';
      i++;
      continue;
    }
    if (c === '|') {
      celulas.push(atual.trim());
      atual = '';
      continue;
    }
    atual += c;
  }
  celulas.push(atual.trim());
  return celulas;
}

/** Extrai ids de requisito de uma célula (`AC3, AC4 (lista)` → `[AC3, AC4]`). */
export function extractRequirements(celula: string): string[] {
  const ids = new Set<string>();
  for (const m of celula.matchAll(/\b(AC-?\d+(?:\.\d+)?|CA-?\d+(?:\.\d+)?|R\d{1,3}|RN-?\d{1,3})\b/g)) {
    ids.add((m[1] ?? '').toUpperCase().replace(/^(AC|CA|RN)-?/, (p) => `${p.replace('-', '')}-`));
  }
  return [...ids];
}

interface ColumnMap {
  id: number;
  title: number;
  requirements: number;
  type: number;
  module?: number;
  priority?: number;
}

/** Descobre o índice de cada coluna pelo cabeçalho — o alvo escolhe a ordem. */
export function mapColumns(headers: string[]): ColumnMap | null {
  const norm = headers.map((h) => h.toLowerCase().trim());

  /**
   * Casa exato primeiro, depois prefixo.
   *
   * Sem isso, `acha('id','ct','caso')` devolvia a coluna `Caso` (prefixo de
   * `caso` casa com `caso`) antes de `ID` — e todos os 25 CTs saíam sem
   * requisito. O bug custou uma rodada; o comentário custa duas linhas.
   */
  const acha = (...nomes: string[]): number => {
    for (const nome of nomes) {
      const exato = norm.indexOf(nome);
      if (exato >= 0) return exato;
    }
    for (const nome of nomes) {
      const prefixo = norm.findIndex((h) => h.startsWith(nome));
      if (prefixo >= 0) return prefixo;
    }
    return -1;
  };

  const id = acha('id', 'ct');
  const title = acha('caso', 'título', 'titulo', 'descrição', 'descricao');
  const requirements = acha('requisito', 'req', 'critério', 'criterio');
  const type = acha('tipo');

  if (id < 0 || type < 0) return null;
  const titleIdx = title >= 0 && title !== id ? title : id;

  return {
    id,
    title: titleIdx,
    requirements,
    type,
    module: acha('módulo', 'modulo'),
    priority: acha('prioridade', 'prio'),
  };
}

/**
 * Lê o plano.
 *
 * `ctIdPattern` vem do contrato: um alvo que usa `TC-1` em vez de `CT-001`
 * continua funcionando sem mudar o harness.
 */
export function parseTestPlan(markdown: string, ctIdPattern = 'CT-\\d{3}'): ParsedPlan {
  const casoRe = new RegExp(`^${ctIdPattern}$`);
  const casos: PlanCase[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const sections: string[] = [];
  const impactAreas: string[] = [];

  // Cada tabela é lida em separado: o plano tem várias (requisitos, impacto,
  // casos). Escolher o header uma vez só globalmente pegava a tabela errada —
  // o defeito que deixava todos os 25 CTs "sem requisito".
  let colunas: ColumnMap | null = null;
  let vistos = 0;
  let secaoAtual = '';

  for (const linha of markdown.split('\n')) {
    const secao = /^#{2,3}\s+(.+)$/.exec(linha);
    if (secao?.[1]) {
      secaoAtual = secao[1].trim();
      sections.push(secaoAtual);
      colunas = null; // nova seção, nova tabela: o header anterior não vale
    }

    if (!linha.trim().startsWith('|')) {
      colunas = null; // tabela terminou
      continue;
    }

    const celulas = splitRow(linha);

    // Área de impacto: a célula começa com um code-span (`` `X` (rota GET) ``).
    if (/impacto/i.test(secaoAtual)) {
      const primeira = (celulas[0] ?? '').replace(/\*\*/g, '').trim();
      const area = /^`([^`]+)`/.exec(primeira);
      const ehSeparador = /^:?-{2,}/.test(primeira);
      const ehCabecalho = /^área|^item|^rota/i.test(primeira);
      if (area?.[1] && !ehSeparador && !ehCabecalho) impactAreas.push(area[1]);
    }

    if (celulas.length < 2) continue;
    if (/^:?-{2,}/.test((celulas[0] ?? '').trim())) continue; // separador

    // O header pode ter 2 colunas (ID + Tipo); o guard de tamanho vem DEPOIS,
    // senão uma tabela mínima nunca é reconhecida.
    if (!colunas) {
      const mapa = mapColumns(celulas);
      if (mapa) colunas = mapa;
      continue;
    }

    const idCel = celulas[colunas.id] ?? '';
    const idLimpo = idCel.replace(/[`*]/g, '').trim();
    if (!casoRe.test(idLimpo)) {
      if (/\bCT-?\d/i.test(idCel)) {
        warnings.push(`linha com CT fora do padrão "${ctIdPattern}": ${idCel.slice(0, 40)}`);
      }
      continue;
    }

    vistos++;
    const tipoRaw = celulas[colunas.type] ?? '';
    const requisitos = colunas.requirements >= 0 ? extractRequirements(celulas[colunas.requirements] ?? '') : [];
    const temas = ['claro', 'escuro', '1366', '1920'].filter((t) => linha.toLowerCase().includes(t));

    casos.push({
      id: idLimpo,
      title: (celulas[colunas.title] ?? '').replace(/[`*]/g, '').trim(),
      requirements: requisitos,
      type: normalizeCaseType(tipoRaw),
      rawType: tipoRaw,
      module: colunas.module !== undefined && colunas.module >= 0 ? celulas[colunas.module] : undefined,
      priority: colunas.priority !== undefined && colunas.priority >= 0 ? celulas[colunas.priority] : undefined,
      themes: temas,
    });
  }

  if (vistos === 0) {
    errors.push(`nenhum caso de teste no padrão "${ctIdPattern}" — o plano precisa de uma tabela com coluna ID e Tipo`);
  }

  const semRequisito = casos.filter((c) => c.requirements.length === 0);
  if (semRequisito.length > 0) {
    warnings.push(`${semRequisito.length} caso(s) sem requisito citado: ${semRequisito.map((c) => c.id).join(', ')}`);
  }

  return { cases: casos, sections, impactAreas, errors, warnings };
}

/** Resumo para o CLI e para o laudo. */
export function summarizePlan(plan: ParsedPlan): string {
  const porTipo = plan.cases.reduce<Record<string, number>>((acc, c) => {
    acc[c.type] = (acc[c.type] ?? 0) + 1;
    return acc;
  }, {});
  const tipos = Object.entries(porTipo).map(([t, n]) => `${t} ${n}`).join(' · ');
  return `${plan.cases.length} caso(s) (${tipos || 'nenhum'}) · ${plan.impactAreas.length} área(s) de impacto`;
}
