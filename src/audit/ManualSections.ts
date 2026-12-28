import fs from 'node:fs';
import path from 'node:path';

/**
 * ManualSections — seções escritas à mão pelo auditor, que o `--laudo` não pode apagar.
 *
 * Antes o `ai verify audit <ID> --laudo` regenerava o `laudo.md` do zero e as seções
 * manuais (Limitações, Massa e rollback, Decisões da usuária) sumiam; o alvo mantinha
 * scripts para recolar tudo depois de cada geração, e o portão lia dispensas de um
 * laudo que ainda não tinha sido recolado (Improvement 73700).
 *
 * Agora cada seção manual é um arquivo `<auditDir>/secoes/<ordem>-<nome>.md` cuja
 * primeira linha é `## <Título>`. O laudo inclui o corpo de cada uma e o portão lê as
 * dispensas (`n/a <item>: <motivo>`) também desses arquivos. Arquivo é a fonte; o laudo
 * é derivado.
 */
export interface ManualSections {
  /** Títulos na ordem dos arquivos. */
  names: string[];
  /** Corpo (linhas depois do título) por título. */
  bodies: Record<string, string[]>;
  /** Texto bruto de todas as seções (para extrair dispensas). */
  text: string;
}

export function readManualSections(auditDir: string): ManualSections {
  const dir = path.join(auditDir, 'secoes');
  const vazio: ManualSections = { names: [], bodies: {}, text: '' };
  if (!fs.existsSync(dir)) return vazio;
  const arquivos = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const out: ManualSections = { names: [], bodies: {}, text: '' };
  for (const f of arquivos) {
    const texto = fs.readFileSync(path.join(dir, f), 'utf8');
    const linhas = texto.replace(/\r\n/g, '\n').split('\n');
    const titulo = /^##\s+(.+?)\s*$/.exec(linhas[0] ?? '')?.[1];
    if (!titulo) continue;
    let corpo = linhas.slice(1);
    while (corpo.length > 0 && corpo[0]?.trim() === '') corpo = corpo.slice(1);
    while (corpo.length > 0 && corpo[corpo.length - 1]?.trim() === '') corpo = corpo.slice(0, -1);
    if (!out.names.includes(titulo)) out.names.push(titulo);
    out.bodies[titulo] = corpo;
    out.text += `${texto.trimEnd()}\n\n`;
  }
  return out;
}
