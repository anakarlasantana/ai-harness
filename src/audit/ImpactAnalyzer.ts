/**
 * ImpactAnalyzer — do diff até as telas, sem o ruído que matou a versão anterior.
 *
 * PROBLEMA MEDIDO (relatório de auditoria de uma HU real): a heurística
 * "procurar o nome do método em todo o `src/`" listou **632 áreas**, quase todas
 * por coincidência de nome (`execute`, `findAll`, `buildOrderBy` existem em
 * dezenas de classes). O plano precisou justificar 531 `n/a` — trabalho humano
 * gerado por ruído de máquina.
 *
 * SOLUÇÃO — precisão antes de cobertura, em três cortes:
 *   1. **call-site**: só conta quem INVOCA o símbolo (`x.metodo(`, `metodo(`)
 *      ou o INJETA (`constructor(private x: X)`), não quem tem o mesmo nome;
 *   2. **fecho de DI**: do arquivo alterado, sobe só pelos tipos que ele
 *      injeta/exporta até achar controller ou página;
 *   3. **colapso**: o que sobra vira UMA linha com contagem e motivo, não 500
 *      linhas de `n/a`.
 *
 * Fundamento (Lauren Tan, 15:32): automatizar um laço ruidoso só produz mais
 * ruído para alguém filtrar depois. O mapa de impacto existe para direcionar
 * o teste, não para provar esforço.
 */

export type AreaKind = 'route' | 'page' | 'generic';

export interface ImpactArea {
  /** Identificador estável para o plano citar (`GET /capacity-list`, `index.vue`). */
  id: string;
  kind: AreaKind;
  /** Por que esta área entrou (rastro para o auditor conferir). */
  reason: string;
  /** Arquivo de origem no repo onde a área aparece. */
  source: string;
}

export interface CollapsedGroup {
  /** Motivo do agrupamento (ex.: "nome de método sem call-site"). */
  reason: string;
  count: number;
  /** Até 3 exemplos, para o auditor saber o que foi agrupado. */
  samples: string[];
}

export interface ImpactReport {
  /** Áreas que exigem CT de regressão ou `n/a` justificado. */
  areas: ImpactArea[];
  /** Ruído agrupado — entra no relatório como UMA linha por motivo. */
  collapsed: CollapsedGroup[];
  /** Arquivos lidos/analisados (para reprodutibilidade). */
  scannedFiles: number;
  /** Avisos: símbolo não resolvido, glob sem match, etc. */
  warnings: string[];
}

/** Um símbolo tocado pelo diff. */
export interface TouchedSymbol {
  /** Nome do símbolo (método, classe exportada, componente). */
  name: string;
  /** Arquivo onde foi alterado. */
  file: string;
  /** `method` | `class` | `component` | `unknown`. */
  kind: 'method' | 'class' | 'component' | 'unknown';
}

/**
 * Extrai símbolos tocados a partir do diff e do conteúdo do arquivo.
 *
 * Só o que pode ter efeito fora do arquivo interessa: métodos, classes
 * exportadas e componentes. Constante e tipo interno não geram área.
 */
export function extractTouchedSymbols(
  file: string,
  content: string,
  changedLines: Set<number>,
): TouchedSymbol[] {
  const linhas = content.split('\n');
  const simbolos = new Map<string, TouchedSymbol>();

  const add = (name: string, kind: TouchedSymbol['kind']): void => {
    if (!name || name.length < 3) return;
    if (['if', 'for', 'while', 'switch', 'catch', 'constructor', 'return'].includes(name)) return;
    if (!simbolos.has(`${kind}:${name}`)) simbolos.set(`${kind}:${name}`, { name, file, kind });
  };

  for (const linha of changedLines) {
    const texto = linhas[linha - 1] ?? '';
    if (!texto.trim()) continue;

    // método de classe (2+ espaços, indentação de corpo de classe)
    const metodo = /^\s{2,}(?:public |private |protected )?(?:static )?(?:async )?(?:get |set )?([a-zA-Z_$][\w$]*)\s*[(<]/.exec(texto);
    if (metodo?.[1]) add(metodo[1], 'method');

    // classe exportada — pode estar em linha não alterada (o corpo mudou, não o `class`)
    const classe = /export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(texto);
    if (classe?.[1]) add(classe[1], 'class');

    // defineComponent / script setup não têm nome de classe: o nome é o arquivo
    const componente = /\bdefineComponent\s*\(|export\s+default\s*\{/.exec(texto);
    if (componente && /\.(vue|tsx?|jsx?)$/.test(file)) {
      add(file.replace(/^.*\//, '').replace(/\.(vue|tsx?|jsx?)$/, ''), 'component');
    }
  }

  // A classe que ENVOLVE a mudança também é símbolo: quem a injeta é afetado.
  // Sem isso, alterar só um método perderia o rastro de quem usa a classe.
  for (const m of content.matchAll(/export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g)) {
    const nome = m[1];
    const inicio = m.index ?? 0;
    const linhaClasse = content.slice(0, inicio).split('\n').length;
    const ultimaAlterada = Math.max(...changedLines);
    if (nome && linhaClasse <= ultimaAlterada + 200) add(nome, 'class');
  }

  return [...simbolos.values()];
}

/**
 * Monta os padrões que caracterizam **chamada** de um símbolo.
 *
 * `name-match` (o modo antigo) devolve `[nome]` e é o que gera ruído; existe
 * só para alvo legado que queira reproduzir o comportamento anterior.
 */
export function callSitePatterns(name: string, kind: TouchedSymbol['kind']): RegExp[] {
  const escapado = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  if (kind === 'class') {
    return [
      new RegExp(`\\bnew\\s+${escapado}\\s*[(<]`), // instanciação
      new RegExp(`:\\s*${escapado}\\b`), // injeção por tipo
      new RegExp(`<${escapado}>`), // genérico
      new RegExp(`\\b${escapado}\\.prototype\\b`),
    ];
  }

  // método: `obj.name(` ou `name(` encostado no começo da expressão
  return [
    new RegExp(`\\.${escapado}\\s*\\(`),
    new RegExp(`(?:^|[^.\\w])${escapado}\\s*\\(`),
  ];
}

/**
 * Padrões que provam **declaração** (não chamada):
 * `execute(): X {`, `async execute(`, `execute = (`, `execute: (...`.
 *
 * Sem este corte, `async execute(input) {` casa o padrão de chamada e todo
 * método que compartilha nome vira "chamador" — exatamente o ruído que a
 * versão anterior produzia em massa.
 */
export function declarationPatterns(name: string): RegExp[] {
  const e = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [
    new RegExp(`(?:^|\\s)(?:async\\s+)?${e}\\s*\\([^)]*\\)\\s*:\\s*[A-Za-z<{(]`), // execute(x): T {
    new RegExp(`(?:^|\\s)(?:async\\s+)?${e}\\s*\\([^)]*\\)\\s*\\{`), // execute(x) {
    new RegExp(`(?:public|private|protected|static)\\s+(?:async\\s+)?${e}\\s*\\(`), // modificador
    new RegExp(`(?:const|let|var|readonly)\\s+${e}\\s*[:=]`), // campo
    new RegExp(`^\\s*(?:async\\s+)?${e}\\s*=\\s*(?:async\\s*)?\\(`), // arrow
  ];
}

/** A linha é uma declaração de símbolo (não uma chamada)? */
export function isDeclaration(line: string, name: string): boolean {
  return declarationPatterns(name).some((re) => re.test(line));
}

/**
 * O texto CHAMA o símbolo?
 *
 * Linha a linha: só conta se casar um padrão de chamada **e** não for
 * declaração. É a diferença entre "quem usa" e "quem tem o mesmo nome".
 */
export function invokes(texto: string, name: string, kind: TouchedSymbol['kind']): boolean {
  const padroes = callSitePatterns(name, kind);

  for (const linha of texto.split('\n')) {
    const semComentario = linha.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
    if (!semComentario.trim()) continue;
    if (isDeclaration(semComentario, name)) continue;
    if (padroes.some((re) => re.test(semComentario))) return true;
  }

  return false;
}

/** Uma rota HTTP declarada no controller. */
export interface RouteDecl {
  method: string;
  path: string;
  /** `GET /capacity-list` */
  id: string;
}

/**
 * Lê as rotas de um controller.
 *
 * `decorators` cobre NestJS e similares (`@Controller('/x')` + `@Get(':id')`);
 * `express` cobre `router.get('/x', ...)`. O alvo escolhe — o harness não
 * adivinha framework: adivinhar seria criar dependência de stack no `src/`.
 */
export function extractRoutes(content: string, mode: 'decorators' | 'nest' | 'express' | 'none'): RouteDecl[] {
  if (mode === 'none') return [];

  const rotas: RouteDecl[] = [];
  const normalizar = (p: string): string => {
    const limpo = p.trim().replace(/^['"`]?|['"`]$/g, '').replace(/^\/+|\/+$/g, '');
    return limpo ? `/${limpo}` : '';
  };

  if (mode === 'express') {
    const re = /\b(?:router|app)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]*)['"`]/gi;
    for (const m of content.matchAll(re)) {
      const method = (m[1] ?? '').toUpperCase();
      const rota = normalizar(m[2] ?? '');
      rotas.push({ method, path: rota || '/', id: `${method} ${rota || '/'}` });
    }
    return rotas;
  }

  const base = /@Controller\s*\(\s*['"`]([^'"`]*)['"`]/.exec(content)?.[1] ?? '';
  const prefixo = normalizar(base);
  const re = /@(Get|Post|Put|Patch|Delete)\s*\(\s*(?:['"`]([^'"`]*)['"`])?/g;

  for (const m of content.matchAll(re)) {
    const method = (m[1] ?? '').toUpperCase();
    const sub = normalizar(m[2] ?? '');
    const rota = `${prefixo}${sub}` || '/';
    rotas.push({ method, path: rota, id: `${method} ${rota}` });
  }

  return rotas;
}

/**
 * Um arquivo de frontend "usa" a rota quando cita o segmento mais específico
 * dela (ex.: `available-capacity-list`). É heurística de texto, e por isso o
 * resultado vai como **candidato** — nunca como área provada.
 */
export function routeSignature(path: string): string | null {
  const partes = path.split('/').filter((p) => p && !p.startsWith(':') && !p.startsWith('{'));
  if (partes.length === 0) return null;
  return partes.reduce((a, b) => (b.length > a.length ? b : a), '');
}

/** Dobra nomes repetidos em um grupo com contagem — o antídoto ao ruído. */
export function collapse(
  entradas: { name: string; reason: string }[],
  maxAreas: number,
): { kept: { name: string; reason: string }[]; groups: CollapsedGroup[] } {
  if (entradas.length <= maxAreas) return { kept: entradas, groups: [] };

  const porMotivo = new Map<string, string[]>();
  for (const e of entradas) {
    const lista = porMotivo.get(e.reason) ?? [];
    lista.push(e.name);
    porMotivo.set(e.reason, lista);
  }

  const groups: CollapsedGroup[] = [...porMotivo.entries()].map(([reason, names]) => ({
    reason,
    count: names.length,
    samples: names.slice(0, 3),
  }));

  return { kept: [], groups };
}

/** Relatório legível: o que o plano do alvo precisa citar linha a linha. */
export function renderImpactReport(report: ImpactReport): string {
  const l: string[] = [];
  l.push(`# Mapa de impacto (${report.areas.length} área(s), ${report.scannedFiles} arquivo(s) lidos)`);
  l.push('');

  if (report.areas.length === 0) {
    l.push('_Nenhuma área identificada automaticamente — mapeie à mão a partir do diff._');
  } else {
    l.push('| Área | Tipo | Por quê | Origem |');
    l.push('| :--- | :--- | :--- | :--- |');
    for (const a of report.areas) {
      l.push(`| \`${a.id}\` | ${a.kind} | ${a.reason} | ${a.source} |`);
    }
  }

  if (report.collapsed.length > 0) {
    l.push('');
    l.push('## Ruído agrupado (não precisa virar CT)');
    l.push('');
    for (const g of report.collapsed) {
      l.push(`- ${g.count} ocorrência(s): ${g.reason} — ex.: ${g.samples.map((s) => `\`${s}\``).join(', ')}`);
    }
  }

  if (report.warnings.length > 0) {
    l.push('');
    l.push('## Avisos');
    l.push('');
    for (const w of report.warnings) l.push(`- ${w}`);
  }

  return l.join('\n');
}

/** Arquivos do repositório, para varrer. Devolve caminhos relativos. */
export interface RepoFiles {
  /** Arquivos de origem (já filtrados por glob e ignore). */
  all: string[];
  /** Lê um arquivo do repo. */
  read: (rel: string) => string;
}

export interface ImpactInput {
  /** Símbolos tocados pelo diff (de `extractTouchedSymbols`). */
  symbols: TouchedSymbol[];
  /** Arquivos alterados (relativos ao repo). */
  changedFiles: string[];
  files: RepoFiles;
  /** Regra declarada pelo alvo. */
  rule: {
    routes: 'decorators' | 'nest' | 'express' | 'none';
    symbolCallers: { mode: 'call-site' | 'name-match' };
    maxAreas: number;
    controllerGlobs?: string[];
    pageGlobs?: string[];
    /** Arquivos que nunca viram área (spec, dist, node_modules). */
    ignore?: string[];
  };
}

/** Um arquivo casa com o glob? Suporta `**`, `*` e sufixo. */
export function matchesGlob(rel: string, glob: string): boolean {
  const normalizado = glob.replace(/\\/g, '/');
  const alvo = rel.replace(/\\/g, '/');
  const corpo = normalizado
    .split('**')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
    .join('.*');
  return new RegExp(`^${corpo}$`).test(alvo);
}

/**
 * Um arquivo casa com QUALQUER glob da lista, considerando o sufixo.
 *
 * `**\/*.spec.ts` como regex ancorada exige que o caminho tenha ao menos um
 * nível de diretório — um `x.spec.ts` na raiz não casaria. Por isso o casamento
 * também é testado contra o "resto" do caminho: o que o `**` já come.
 */
export function matchesAnyGlob(rel: string, globs: string[]): boolean {
  const alvo = rel.replace(/\\/g, '/');
  return globs.some((g) => {
    if (matchesGlob(alvo, g)) return true;
    // testa cada sufixo de diretório: `**/x` também casa `a/b/x`
    const partes = alvo.split('/');
    for (let i = 1; i < partes.length; i++) {
      if (matchesGlob(partes.slice(i).join('/'), g)) return true;
    }
    return false;
  });
}

/**
 * Monta o mapa de impacto — **com cache de leitura e pré-filtro por nome**.
 *
 * DESEMPENHO (defeito medido num workspace real): 729 arquivos alterados × 1177
 * arquivos fonte = 857 mil leituras, e o comando não terminava. Duas correções:
 *
 *   1. **cache**: cada arquivo é lido uma vez, não uma vez por símbolo;
 *   2. **pré-filtro**: o nome do símbolo precisa aparecer no TEXTO do arquivo —
 *      mas a decisão de ler vem de um índice montado uma vez com o conteúdo.
 *
 * A precisão (call-site) continua igual; muda só quanto custa chegar nela.
 */
export function analyzeImpact(input: ImpactInput): ImpactReport {
  const { symbols, files, rule } = input;
  const areas: ImpactArea[] = [];
  const warnings: string[] = [];
  const ruido: { name: string; reason: string }[] = [];

  const vistos = new Set<string>();
  const addArea = (area: ImpactArea): void => {
    if (vistos.has(area.id)) return;
    vistos.add(area.id);
    areas.push(area);
  };

  // 1. Lê cada arquivo UMA vez e guarda o texto (cache por execução).
  const conteudo = new Map<string, string>();
  const lerComCache = (rel: string): string => {
    const cache = conteudo.get(rel);
    if (cache !== undefined) return cache;
    const texto = files.read(rel) ?? '';
    conteudo.set(rel, texto);
    return texto;
  };

  // 2. Índice: para cada símbolo, quais arquivos mencionam o nome (uma passada).
  //    Sem isto, o custo é |símbolos| × |arquivos|.
  const mencoes = new Map<string, string[]>();
  for (const rel of files.all) {
    const texto = lerComCache(rel);
    if (!texto) continue;
    for (const simbolo of symbols) {
      if (!texto.includes(simbolo.name)) continue;
      const lista = mencoes.get(simbolo.name) ?? [];
      lista.push(rel);
      mencoes.set(simbolo.name, lista);
    }
  }

  const ehController = (rel: string): boolean =>
    (rule.controllerGlobs ?? []).some((g) => matchesGlob(rel, g)) || /\.controller\.(ts|js)$/.test(rel);
  const ehPagina = (rel: string): boolean =>
    (rule.pageGlobs ?? ['src/pages/**', 'src/views/**']).some((g) => matchesGlob(rel, g));

  for (const simbolo of symbols) {
    const candidatos = (mencoes.get(simbolo.name) ?? []).filter((rel) => rel !== simbolo.file);
    const chamadores: string[] = [];

    for (const rel of candidatos) {
      const texto = lerComCache(rel);
      const match =
        rule.symbolCallers.mode === 'name-match'
          ? new RegExp(`\\b${simbolo.name}\\b`).test(texto)
          : // controller "usa" o símbolo ao injetá-lo (o tipo aparece), mesmo
            // sem invocar o método: é ele que expõe a rota.
            (ehController(rel) && new RegExp(`\\b${simbolo.name}\\b`).test(texto)) ||
            invokes(texto, simbolo.name, simbolo.kind);

      if (match) chamadores.push(rel);
    }

    if (chamadores.length === 0) {
      warnings.push(`${simbolo.name} (${simbolo.file}): sem chamador encontrado — confira à mão`);
      continue;
    }

    const controllers = new Set<string>();
    for (const c of chamadores) {
      if (ehController(c)) controllers.add(c);
    }

    if (controllers.size === 0) {
      for (const c of chamadores) {
        ruido.push({ name: c, reason: `chama ${simbolo.name}, mas não é controller` });
      }
    }

    for (const ctrl of controllers) {
      const rotas = extractRoutes(lerComCache(ctrl), rule.routes);
      if (rotas.length === 0) {
        warnings.push(`${ctrl}: controller sem rota identificada (modo ${rule.routes})`);
        continue;
      }
      for (const rota of rotas) {
        addArea({
          id: rota.id,
          kind: 'route',
          reason: `controller ${ctrl} chama ${simbolo.name}`,
          source: ctrl,
        });

        const assinatura = routeSignature(rota.path);
        if (!assinatura) continue;
        for (const rel of files.all) {
          if (!ehPagina(rel) && !rule.pageGlobs) continue;
          const texto = lerComCache(rel);
          if (texto.includes(assinatura)) {
            addArea({
              id: rel.replace(/^.*\//, ''),
              kind: 'page',
              reason: `cita "${assinatura}" de ${rota.id}`,
              source: rel,
            });
          }
        }
      }
    }
  }

  // Arquivos de tela alterados entram sempre: mudaram, então merecem CT.
  // Exceto o que o alvo mandou ignorar (spec, dist): teste de tela não é tela.
  for (const rel of input.changedFiles) {
    if (ehPagina(rel) && !(rule.ignore?.some((g) => matchesGlob(rel, g) || matchesAnyGlob(rel, [g])) ?? false)) {
      addArea({ id: rel.replace(/^.*\//, ''), kind: 'page', reason: 'arquivo de tela alterado', source: rel });
    }
  }

  const { kept, groups } = collapse(ruido, rule.maxAreas);
  for (const k of kept) {
    warnings.push(`impacto possivelmente indireto: ${k.name} — ${k.reason}`);
  }

  return { areas, collapsed: groups, scannedFiles: files.all.length, warnings };
}
