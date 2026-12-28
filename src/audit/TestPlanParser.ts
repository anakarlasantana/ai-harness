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

/**
 * Caminho que o caso percorre.
 *
 * Existe porque "cobrir o requisito" é pouco: o defeito que chega ao cliente
 * mora no triste (permissão negada, dado inválido, 404, 5xx). Sem esta
 * dimensão, um plano de 25 casos felizes parece completo e não é.
 *
 * `undefined` = o plano não declarou a coluna (plano legado). O parser avisa e
 * segue — reprovar por coluna ausente quebraria todo plano já auditado.
 */
export type CasePath = 'feliz' | 'triste' | 'regressao';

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
  /** Caminho declarado (`feliz`/`triste`/`regressao`) ou `undefined` se o plano não tem a coluna. */
  path?: CasePath;
  /** Texto original da coluna Caminho. */
  rawPath?: string;
  /** Módulo (quando a coluna existir). */
  module?: string;
  /** Prioridade declarada (quando a coluna existir). */
  priority?: string;
  /** Perfil declarado na coluna Perfil (usado para cobrir permissão negada). */
  profile?: string;
  /** Variante(s) de resposta do fluxo citadas na coluna Resposta (regra 17). */
  resposta?: string;
  /** Tema/largura declarados no caso (claro/escuro/1366). */
  themes: string[];
}

export interface ParsedPlan {
  cases: PlanCase[];
  /** Seções `## ...` encontradas — o portão confere as obrigatórias. */
  sections: string[];
  /** Áreas de impacto citadas (`| \`X\` | ... |`), uma por linha. */
  impactAreas: string[];
  /** O plano declara a coluna Caminho? (legado = false) */
  hasPathColumn: boolean;
  /** Problema de formato que impede a medição. */
  errors: string[];
  /** Avisos que não impedem, mas o autor deve saber. */
  warnings: string[];
}

/**
 * Infere o tipo quando o plano não declara a coluna `Tipo`.
 *
 * O plano real do time (`| CT | CA | Perfil | Passos | Resultado |`) não tem
 * coluna de tipo, mas o texto diz: "API", "POST 201", "tela", "screenshot".
 * Sem a inferência, todo caso caía em `outro` e a matriz de evidência deixava
 * de exigir claro/escuro de um CT que é claramente de UI.
 */
export function inferCaseType(linha: string, titulo: string): PlanCaseType {
  const texto = `${titulo} ${linha}`.toLowerCase();
  if (/screenshot|screenshot|tela|browser|devtools|claro e escuro|captura/.test(texto)) return 'ui';
  if (/\b(api|curl|get|post|patch|put|delete|http|status)\b/.test(texto)) return 'api';
  return 'outro';
}

/** Normaliza o texto da coluna Tipo em algo comparável. */
export function normalizeCaseType(raw: string): PlanCaseType {
  const t = raw.toLowerCase();
  if (/\best[áa]tic/.test(t)) return 'estatico';
  if (/\bapi\b/.test(t)) return 'api';
  if (/\bui\b|\bbrowser\b|\btela\b/.test(t)) return 'ui';
  return 'outro';
}

/**
 * Normaliza o texto da coluna Caminho.
 *
 * Aceita o vocabulário que o time já usa de fato (`UI/Negativo`,
 * `caminho triste`, `happy path`) além dos três valores canônicos — o objetivo
 * é medir plano escrito por humano, não obrigar retrabalho de nomenclatura.
 */
export function normalizeCasePath(raw: string): CasePath | undefined {
  const t = raw.toLowerCase().trim();
  if (t === '') return undefined;
  if (/triste|negativ|erro|falha|sad|invalid|permiss/.test(t)) return 'triste';
  if (/regress/.test(t)) return 'regressao';
  if (/feliz|happy|positiv|sucesso/.test(t)) return 'feliz';
  return undefined;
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
  const normalizar = (raw: string) =>
    raw.toUpperCase().replace(/^(AC|CA|RN|PR|HS|MS)-?/, (p) => `${p.replace('-', '')}-`);

  // Faixa: `R1–R6` (en-dash), `R1-R6` (hífen), `R1...R6`, `R1 a R6`.
  // Sem expandir a faixa, CT-01 que cobre "R1–R6" só contava R1, e o
  // `--autonomous` acusava (falso) requisito sem cenário.
  for (const m of celula.matchAll(/(R|CA|AC|RN|PR|HS|MS)-?(\d{1,3})\s*(?:–|—|-|\.\.+|\ba\b)\s*(?:\1-?)?(\d{1,3})/gi)) {
    const prefixo = (m[1] ?? 'R').toUpperCase();
    const de = Number(m[2]);
    const ate = Number(m[3]);
    if (de <= ate && ate - de <= 200) {
      for (let n = de; n <= ate; n++) ids.add(normalizar(`${prefixo}${n}`));
    }
  }

  for (const m of celula.matchAll(/\b(AC-?\d+(?:\.\d+)?|CA-?\d+(?:\.\d+)?|R\d{1,3}|RN-?\d{1,3}|PR-?\d{1,3}|HS-?\d{1,3}|MS-?\d{1,3})\b/g)) {
    ids.add(normalizar(m[1] ?? ''));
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
  path?: number;
  profile?: number;
  resposta?: number;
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
      // `ct` é o único nome curto ambíguo: como prefixo casaria com "caminho".
      // Já `ca` (critério) e `id` precisam casar como prefixo de "CA"/"ID".
      if (nome === 'ct') continue;
      const prefixo = norm.findIndex((h) => h.startsWith(nome));
      if (prefixo >= 0) return prefixo;
    }
    return -1;
  };

  // `ct` é o cabeçalho usado em planos reais do time (coluna `| CT | Perfil | …`).
  // Como prefixo, `ct` casaria com "caminho"; o `acha` só aceita exato para 2 letras.
  const id = acha('id', 'ct');
  const title = acha('caso', 'título', 'titulo', 'descrição', 'descricao', 'passos', 'passo');
  const requirements = acha('requisito', 'req', 'critério', 'criterio', 'ca');
  // `Tipo` é opcional de propósito: plano real do time escreve
  // `| CT | CA | Perfil | Passos | Resultado esperado |` e não declara tipo.
  // Exigir a coluna fazia um plano legível ser dado como ilegível — e aí o
  // sensor acusava categorias tristes de um arquivo que ninguém leu.
  const type = acha('tipo');

  if (id < 0) return null;
  const titleIdx = title >= 0 && title !== id ? title : id;

  return {
    id,
    title: titleIdx,
    requirements,
    type,
    module: acha('módulo', 'modulo'),
    priority: acha('prioridade', 'prio'),
    // `caminho` é o nome canônico; `cenário`/`via` são aceitos porque o plano
    // do time mistura vocabulário (Böckeler: o harness mede, não dita prosa).
    path: acha('caminho', 'cenário', 'cenario', 'path'),
    profile: acha('perfil', 'persona', 'usuário', 'usuario'),
    resposta: acha('resposta', 'variante'),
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
  let hasPathColumn = false;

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
      if (mapa) {
        colunas = mapa;
        if (mapa.path !== undefined && mapa.path >= 0) hasPathColumn = true;
      }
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
    const tipoRaw = colunas.type !== undefined && colunas.type >= 0 ? (celulas[colunas.type] ?? '') : '';
    const requisitos = colunas.requirements >= 0 ? extractRequirements(celulas[colunas.requirements] ?? '') : [];
    const temas = ['claro', 'escuro', '1366', '1920'].filter((t) => linha.toLowerCase().includes(t));
    const rawPath = colunas.path !== undefined && colunas.path >= 0 ? (celulas[colunas.path] ?? '') : '';
    const titulo = (celulas[colunas.title] ?? '').replace(/[`*]/g, '').trim();

    casos.push({
      id: idLimpo,
      title: titulo,
      requirements: requisitos,
      // Sem coluna de tipo, infere pelo texto (o plano do time não declara tipo).
      type: tipoRaw.trim() === '' ? inferCaseType(linha, titulo) : normalizeCaseType(tipoRaw),
      rawType: tipoRaw,
      path: normalizeCasePath(rawPath),
      rawPath,
      module: colunas.module !== undefined && colunas.module >= 0 ? celulas[colunas.module] : undefined,
      priority: colunas.priority !== undefined && colunas.priority >= 0 ? celulas[colunas.priority] : undefined,
      profile: colunas.profile !== undefined && colunas.profile >= 0 ? celulas[colunas.profile] : undefined,
      resposta: colunas.resposta !== undefined && colunas.resposta >= 0 ? celulas[colunas.resposta] : undefined,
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

  // Plano legado (sem a coluna Caminho): AVISO, nunca erro. Reprovar aqui
  // quebraria todo plano já auditado — o alvo liga a exigência em
  // `audit.plan.requirePathCoverage`, onde é política, não parser.
  if (!hasPathColumn && casos.length > 0) {
    warnings.push(
      'plano sem coluna "Caminho" (feliz/triste/regressao): a cobertura de caminho triste não pode ser medida',
    );
  }
  const semCaminho = casos.filter((c) => hasPathColumn && c.path === undefined);
  if (semCaminho.length > 0) {
    warnings.push(
      `${semCaminho.length} caso(s) sem caminho reconhecido em "Caminho": ${semCaminho.map((c) => c.id).join(', ')} — use feliz, triste ou regressao`,
    );
  }

  return { cases: casos, sections, impactAreas, hasPathColumn, errors, warnings };
}


/** Resumo para o CLI e para o laudo. */
export function summarizePlan(plan: ParsedPlan): string {
  const porTipo = plan.cases.reduce<Record<string, number>>((acc, c) => {
    acc[c.type] = (acc[c.type] ?? 0) + 1;
    return acc;
  }, {});
  const tipos = Object.entries(porTipo).map(([t, n]) => `${t} ${n}`).join(' · ');

  const caminhos = plan.cases.reduce<Record<string, number>>((acc, c) => {
    const k = c.path ?? 'sem-caminho';
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  const porCaminho = Object.entries(caminhos).map(([k, n]) => `${k} ${n}`).join(' · ');

  return `${plan.cases.length} caso(s) (${tipos || 'nenhum'}) · caminho: ${porCaminho} · ${plan.impactAreas.length} área(s) de impacto`;
}

