/**
 * EvidenceMatrix — a captura existe, está nos dois temas, tem tela menor e
 * alguém a inspecionou?
 *
 * O QUE O HARNESS GARANTE (determinístico, zero crédito):
 *   - o arquivo existe e não está vazio;
 *   - cada CT de UI tem captura em cada tema declarado (claro e escuro);
 *   - ao menos uma captura em cada largura exigida (ex.: 1366);
 *   - cada captura aparece no arquivo de inspeção com descrição mínima.
 *
 * O QUE O HARNESS NÃO FAZ: dar veredito visual. Olhar imagem é trabalho de
 * quem vê — e fingir que um `if` viu contraste é a versão de máquina de
 * "achei que estava ok". A inspeção entra como **artefato declarado**, com
 * atribuição quando o alvo informa quem inspecionou.
 *
 * Fundamento (Lauren Tan, pitfall #13): "compiling only proves it compiles";
 * captura que ninguém abriu só prova que o screenshot rodou.
 */

export interface Capture {
  /** Caminho relativo à pasta de evidência. */
  file: string;
  /** CT que a captura serve, quando dá para inferir (`ct-001`, `01`...). */
  ct: string | null;
  /** Tema detectado no nome. */
  theme: 'claro' | 'escuro' | null;
  /** Largura detectada no nome (`1366`), quando houver. */
  width: number | null;
  /** Tamanho em bytes (0 = arquivo vazio, defeito). */
  size: number;
}

export interface InspectionEntry {
  /** Nome do arquivo descrito. */
  file: string;
  /** Texto da linha (sem o nome), usado para medir a descrição. */
  description: string;
  /** Quem inspecionou, quando o alvo informa. */
  author?: string;
}

export interface MatrixRequirement {
  /** Ids de CT que o plano classifica como UI. */
  uiCases: string[];
  themes: ('claro' | 'escuro')[];
  widths: number[];
  minChars: number;
}

export interface MatrixGap {
  /** `capture-missing` | `theme-missing` | `width-missing` | `empty-file` | `not-inspected` | `short-description` */
  kind:
    | 'capture-missing'
    | 'theme-missing'
    | 'width-missing'
    | 'empty-file'
    | 'not-inspected'
    | 'short-description';
  /** CT ou arquivo a que o problema se refere. */
  subject: string;
  detail: string;
}

export interface MatrixReport {
  totalCaptures: number;
  inspected: number;
  /** Lacunas: cada uma precisa virar pendência no laudo ou `n/a` com motivo. */
  gaps: MatrixGap[];
  /** Avisos: não bloqueiam, mas o autor deve saber. */
  warnings: string[];
  /** Capturas com atribuição de quem inspecionou. */
  attributions: { file: string; author: string }[];
}

/**
 * Extrai CT, tema e largura de um nome de arquivo.
 *
 * A convenção do alvo é declarada (`visual.naming`), mas o extrator é tolerante
 * de propósito: nome fora do padrão não pode virar "captura inexistente" —
 * vira aviso, porque o arquivo existe.
 */
export function classifyCapture(file: string, size = 1): Capture {
  const base = file.replace(/^.*[/\\]/, '');
  const nome = base.replace(/\.(png|jpe?g|webp)$/i, '').toLowerCase();

  // CT: `ct-001` (padrão do harness) ou número inicial (`01-...`)
  const ctComPrefixo = /\bct[-_]?(\d{1,4})\b/.exec(nome);
  const ctNumerico = /^(\d{1,4})[-_]/.exec(nome);
  const ct = ctComPrefixo?.[1]
    ? `CT-${ctComPrefixo[1].padStart(3, '0')}`
    : ctNumerico?.[1]
      ? `CT-${ctNumerico[1].padStart(3, '0')}`
      : null;

  const theme: Capture['theme'] = /\bescuro\b|\bdark\b/.test(nome)
    ? 'escuro'
    : /\bclaro\b|\blight\b/.test(nome)
      ? 'claro'
      : null;

  const widthMatch = /(?:^|[-_])(\d{3,4})(?:px)?(?:[-_]|$)/.exec(nome);
  const width = widthMatch?.[1] ? Number(widthMatch[1]) : null;

  return { file: base, ct, theme, width, size };
}

/** Lê o arquivo de inspeção (tabela markdown ou lista `- arquivo: texto`). */
export function parseInspection(texto: string, minChars: number): InspectionEntry[] {
  const entradas: InspectionEntry[] = [];

  for (const linha of texto.split('\n')) {
    const bruta = linha.trim();
    if (!bruta) continue;

    // tabela: `| arquivo.png | CT | descrição | ✅ |`
    if (bruta.startsWith('|')) {
      const celulas = bruta.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const [primeira, ...resto] = celulas;
      if (!primeira || /^:?-{2,}/.test(primeira) || /^captura/i.test(primeira)) continue;
      const arquivo = primeira.replace(/[`*]/g, '');
      if (!/\.(png|jpe?g|webp)$/i.test(arquivo)) continue;
      const descricao = resto.filter((c) => !/^[✅❌⚠️⏭️n\/a|:-]+$/i.test(c)).join(' ').trim();
      const autor = /(?:insp|autor|por)[:\s]+([\w .@-]{3,})/i.exec(descricao)?.[1]?.trim();
      entradas.push({ file: arquivo, description: descricao, author: autor });
      continue;
    }

    // lista: `- arquivo.png: descrição`
    const item = /^[-*]\s*([^\s:]+\.(?:png|jpe?g|webp))\s*[:\-—]\s*(.+)$/i.exec(bruta);
    if (item?.[1]) {
      const descricao = (item[2] ?? '').trim();
      const autor = /(?:insp|autor|por)[:\s]+([\w .@-]{3,})/i.exec(descricao)?.[1]?.trim();
      entradas.push({ file: item[1], description: descricao, author: autor });
    }
  }

  // entradas com descrição curta são mantidas: o relatório é que reprova
  return entradas.map((e) => ({
    ...e,
    description: e.description.length >= minChars ? e.description : e.description,
  }));
}

/**
 * Avalia a matriz de evidência.
 *
 * Regras de honestidade embutidas:
 *   - captura de CT que **não** é UI não é exigida em todos os temas (a regra
 *     de dois temas é para tela);
 *   - captura que existe mas não foi inspecionada é lacuna, não sucesso;
 *   - arquivo de 0 byte é defeito, não evidência;
 *   - sem nenhuma captura, o relatório diz isso — nunca "ok".
 */
export function evaluateMatrix(
  captures: Capture[],
  inspection: InspectionEntry[],
  req: MatrixRequirement,
): MatrixReport {
  const gaps: MatrixGap[] = [];
  const warnings: string[] = [];
  const porArquivo = new Map(inspection.map((e) => [e.file.toLowerCase(), e]));

  // arquivo vazio é defeito
  for (const c of captures) {
    if (c.size === 0) {
      gaps.push({ kind: 'empty-file', subject: c.file, detail: 'arquivo de captura com 0 byte' });
    }
  }

  // captura fora da convenção: existe, então não é "faltando" — é aviso
  const semCt = captures.filter((c) => c.ct === null);
  if (semCt.length > 0) {
    warnings.push(`${semCt.length} captura(s) sem CT no nome (não dá para ligar ao plano): ${semCt.slice(0, 3).map((c) => c.file).join(', ')}`);
  }
  const semTema = captures.filter((c) => c.theme === null);
  if (semTema.length > 0) {
    warnings.push(`${semTema.length} captura(s) sem tema no nome: ${semTema.slice(0, 3).map((c) => c.file).join(', ')}`);
  }

  const capturasDeUi = captures.filter((c) => c.ct !== null && req.uiCases.includes(c.ct));

  // cada CT de UI precisa de captura em cada tema
  for (const ct of req.uiCases) {
    if (req.themes.length === 0) break;
    const doCt = capturasDeUi.filter((c) => c.ct === ct);

    if (doCt.length === 0) {
      gaps.push({ kind: 'capture-missing', subject: ct, detail: 'CT de UI sem nenhuma captura' });
      continue;
    }

    for (const tema of req.themes) {
      if (!doCt.some((c) => c.theme === tema)) {
        gaps.push({
          kind: 'theme-missing',
          subject: ct,
          detail: `sem captura no tema ${tema} (tem: ${doCt.map((c) => c.theme ?? 'sem-tema').join(', ')})`,
        });
      }
    }
  }

  // largura mínima ao menos uma vez (se houver CT de UI)
  for (const largura of req.widths) {
    if (capturasDeUi.length === 0) break;
    if (!captures.some((c) => c.width === largura)) {
      gaps.push({
        kind: 'width-missing',
        subject: `${largura}px`,
        detail: `nenhuma captura em ${largura}px: o layout da tela menor não foi conferido`,
      });
    }
  }

  // toda captura precisa estar inspecionada, com descrição mínima
  for (const c of captures) {
    const entrada = porArquivo.get(c.file.toLowerCase());
    if (!entrada) {
      gaps.push({ kind: 'not-inspected', subject: c.file, detail: 'captura não descrita no arquivo de inspeção' });
      continue;
    }
    if (entrada.description.length < req.minChars) {
      gaps.push({
        kind: 'short-description',
        subject: c.file,
        detail: `descrição com ${entrada.description.length} char(s) (mínimo ${req.minChars})`,
      });
    }
  }

  const attributions = inspection
    .filter((e) => e.author)
    .map((e) => ({ file: e.file, author: e.author ?? '' }));

  return { totalCaptures: captures.length, inspected: inspection.length, gaps, warnings, attributions };
}

/** Resumo de uma linha para o laudo. */
export function summarizeMatrix(report: MatrixReport): string {
  const insp = `${report.inspected}/${report.totalCaptures} captura(s) inspecionada(s)`;
  const lac = report.gaps.length;
  const atrib = report.attributions.length > 0 ? ` · inspeção atribuída (${report.attributions.length})` : ' · inspeção não atribuída';
  return lac === 0 ? `${insp}${atrib} · matriz ok` : `${insp}${atrib} · ${lac} lacuna(s)`;
}

/** Renderiza a matriz para o laudo — inclusive quando está vazia. */
export function renderMatrix(report: MatrixReport): string {
  const l: string[] = [];
  l.push(`**Matriz de evidência:** ${summarizeMatrix(report)}`);
  l.push('');
  if (report.totalCaptures === 0) {
    l.push('_Nenhuma captura encontrada._');
  }
  if (report.gaps.length > 0) {
    l.push('| Lacuna | Item | Detalhe |');
    l.push('| :--- | :--- | :--- |');
    for (const g of report.gaps) l.push(`| ${g.kind} | \`${g.subject}\` | ${g.detail} |`);
  }
  if (report.warnings.length > 0) {
    l.push('');
    for (const w of report.warnings) l.push(`- ⚠️ ${w}`);
  }
  if (report.attributions.length > 0) {
    l.push('');
    l.push('| Captura | Inspecionada por |');
    l.push('| :--- | :--- |');
    for (const a of report.attributions) l.push(`| \`${a.file}\` | ${a.author} |`);
  }
  return l.join('\n');
}
