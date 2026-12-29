// Separado de SessionDemand para o CommandGuard não importar a cadeia de contrato (ciclo de módulos).

/**
 * Quebra um texto de shell em comandos, em TEXTO (o redirecionamento importa:
 * `echo x > f` é escrita). Respeita aspas simples/duplas.
 */
export function splitShellText(text: string): string[] {
  const out: string[] = [];
  let atual = '';
  let quote: "'" | '"' | null = null;
  const fecha = (): void => {
    const t = atual.trim();
    atual = '';
    if (t) out.push(t);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = null;
      atual += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      atual += c;
      continue;
    }
    if (c === '\\' && i + 1 < text.length) {
      atual += c + text[++i]!;
      continue;
    }
    if ((c === '&' && text[i + 1] === '&') || (c === '|' && text[i + 1] === '|')) {
      fecha();
      i++;
      continue;
    }
    if (c === ';' || c === '\n' || c === '|') {
      fecha();
      continue;
    }
    if (c === '&' && (i + 1 >= text.length || text[i + 1] !== '>')) {
      fecha();
      continue;
    }
    atual += c;
  }
  fecha();
  return out;
}
