import fs from 'node:fs';
import { readPng, type PngImage } from './PngReader.js';

/**
 * PixelInspector — o que dá para provar sobre uma captura SEM ver a imagem.
 *
 * CONTEXTO DA DECISÃO: o laudo de uma auditoria real declarava "o modal fica
 * branco no tema escuro" e o print correspondente mede luminância 33.8 (escuro).
 * As duas coisas não podem ser verdade ao mesmo tempo: ou a imagem é de outra
 * rodada, ou o achado foi corrigido e o laudo não atualizou. Um `if` sobre o
 * pixel pega essa inconsistência instantaneamente.
 *
 * TRÊS REGRAS BINÁRIAS (nada de "acho que está feio"):
 *   R1 tema-coerente  — nome diz `escuro` e a imagem é clara (ou vice-versa)
 *   R2 tema-mudou     — o par claro/escuro tem luminância praticamente igual
 *   R3 regiao-branca  — um recorte declarado está branco no tema escuro
 *
 * O QUE NÃO FAZ (de propósito): OCR, segmentação, estética. Falso positivo em
 * massa faz o auditor desligar o check — e aí o ganho é zero.
 *
 * Fundamento (Lauren Tan, pitfall #13): "compiling only proves it compiles".
 * Captura que ninguém abriu só prova que o screenshot rodou; captura que não
 * mede nada só prova que o arquivo existe.
 */

export interface PixelRules {
  enabled: boolean;
  /** Escuro legítimo: média ABAIXO deste valor. */
  darkMaxLuminance: number;
  /** Claro legítimo: média ACIMA deste valor. */
  lightMinLuminance: number;
  /** Par claro/escuro precisa diferir ao menos isto (senão o tema não aplicou). */
  themeDeltaMin: number;
  /** Recortes nomeados (fração 0..1 da imagem) para R3. */
  regions: Record<string, PixelRegion>;
}

export interface PixelRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  /** No tema escuro, fração máxima de pixels claros antes de virar lacuna. */
  maxLightInDark: number;
  /** Rótulo humano da região (vai no laudo). */
  label?: string;
}

export const DEFAULT_PIXEL_RULES: PixelRules = {
  enabled: false,
  darkMaxLuminance: 100,
  // MEDIDO em 21 capturas reais de auditoria: tela clara cheia fica em 240-247,
  // mas uma tela clara COM MODAL/side-panel cai para 136-181 (o conteúdo escuro
  // do overlay puxa a média). Um limiar de 200 marcaria imagem boa como
  // "captura trocada" — falso positivo que mata o recurso. 120 cabe na folga
  // real (escuro max 57 / claro min 136) com margem para variação de conteúdo.
  lightMinLuminance: 120,
  themeDeltaMin: 60,
  regions: {},
};

export interface PixelMeasurement {
  file: string;
  /** `ok` quando a imagem foi lida. */
  status: 'ok' | 'unsupported';
  /** Motivo quando `unsupported` (nunca vira lacuna). */
  reason?: string;
  width?: number;
  height?: number;
  /** Luminância média (0..255), amostrada. */
  luminance?: number;
  /** Fração de pixels claros (lum > 240). */
  lightRatio?: number;
  /** Fração de pixels escuros (lum < 40). */
  darkRatio?: number;
  /** Média por região declarada. */
  regions: Record<string, { luminance: number; lightRatio: number }>;
}

export interface PixelGap {
  kind: 'theme-mismatch' | 'theme-not-applied' | 'region-light-in-dark';
  subject: string;
  detail: string;
  /** Medição que sustenta a lacuna (transparência: o auditor confere o número). */
  measured: string;
}

export interface PixelReport {
  enabled: boolean;
  measured: PixelMeasurement[];
  gaps: PixelGap[];
  warnings: string[];
}

/** Lê a imagem e mede (amostragem para não ler 2M de pixels por captura). */
export function measureImage(file: string, absPath: string, rules: PixelRules, step = 8): PixelMeasurement {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(absPath);
  } catch (err) {
    return { file, status: 'unsupported', reason: `não foi possível ler: ${(err as Error).message}`, regions: {} };
  }

  const lido = readPng(buf);
  if (!lido.ok) return { file, status: 'unsupported', reason: lido.reason, regions: {} };

  const img = lido.image;
  const lum = (x: number, y: number): number => {
    const i = y * img.stride + x * img.channels;
    const r = img.data[i] ?? 0;
    const g = img.data[i + 1] ?? r;
    const b = img.data[i + 2] ?? r;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  // Amostragem global
  let soma = 0;
  let n = 0;
  let claros = 0;
  let escuros = 0;
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const l = lum(x, y);
      soma += l;
      n++;
      if (l > 240) claros++;
      if (l < 40) escuros++;
    }
  }

  // Regiões declaradas
  const regioes: Record<string, { luminance: number; lightRatio: number }> = {};
  for (const [nome, reg] of Object.entries(rules.regions)) {
    regioes[nome] = measureRegion(img, reg, lum, step);
  }

  return {
    file,
    status: 'ok',
    width: img.width,
    height: img.height,
    luminance: n > 0 ? soma / n : 0,
    lightRatio: n > 0 ? claros / n : 0,
    darkRatio: n > 0 ? escuros / n : 0,
    regions: regioes,
  };
}

function measureRegion(
  img: PngImage,
  reg: PixelRegion,
  lum: (x: number, y: number) => number,
  step: number,
): { luminance: number; lightRatio: number } {
  const x0 = Math.max(0, Math.floor(reg.x * img.width));
  const y0 = Math.max(0, Math.floor(reg.y * img.height));
  const x1 = Math.min(img.width, Math.ceil((reg.x + reg.w) * img.width));
  const y1 = Math.min(img.height, Math.ceil((reg.y + reg.h) * img.height));

  let soma = 0;
  let n = 0;
  let claros = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const l = lum(x, y);
      soma += l;
      n++;
      if (l > 240) claros++;
    }
  }

  return { luminance: n > 0 ? soma / n : 0, lightRatio: n > 0 ? claros / n : 0 };
}

/** Tema declarado no nome do arquivo (`-escuro`/`-claro`, `dark`/`light`). */
export function themeOfName(file: string): 'claro' | 'escuro' | null {
  const n = file.toLowerCase();
  if (/\bescuro\b|\bdark\b/.test(n)) return 'escuro';
  if (/\bclaro\b|\blight\b/.test(n)) return 'claro';
  return null;
}

/** Agrupa por "slug" (nome sem tema/largura/prefixo numérico) para achar pares. */
export function pairKey(file: string): string {
  return file
    .toLowerCase()
    .replace(/\.(png|jpe?g|webp)$/i, '')
    .replace(/^\d+[-_]/, '') // prefixo de ordem (01-, 02-) não identifica a tela
    .replace(/\b(escuro|claro|dark|light)\b/g, '')
    .replace(/\b\d{3,4}(px)?\b/g, '')
    .replace(/[-_]{2,}/g, '-')
    .replace(/^[-_]|[-_]$/g, '');
}

/**
 * Aplica as três regras.
 *
 * Toda lacuna carrega a **medição** que a sustenta — o auditor confere o
 * número em vez de confiar no check. É a mesma regra do `EvidenceCollector`:
 * veredito sem artefato não é veredito.
 */
export function evaluatePixels(measurements: PixelMeasurement[], rules: PixelRules): PixelReport {
  if (!rules.enabled) {
    return { enabled: false, measured: [], gaps: [], warnings: ['verificação de pixel desligada (visual.pixels.enabled)'] };
  }

  const gaps: PixelGap[] = [];
  const warnings: string[] = [];
  const legiveis = measurements.filter((m) => m.status === 'ok');

  for (const m of measurements) {
    if (m.status === 'unsupported') {
      warnings.push(`${m.file}: não medido (${m.reason}) — não conta como lacuna`);
    }
  }

  // R1 — tema coerente com o nome
  for (const m of legiveis) {
    const tema = themeOfName(m.file);
    if (!tema || m.luminance === undefined) continue;

    if (tema === 'escuro' && m.luminance > rules.lightMinLuminance) {
      gaps.push({
        kind: 'theme-mismatch',
        subject: m.file,
        detail: `nome diz "escuro" mas a imagem é clara (possível captura trocada)`,
        measured: `luminância ${m.luminance.toFixed(1)} > ${rules.lightMinLuminance}`,
      });
    }
    if (tema === 'claro' && m.luminance < rules.darkMaxLuminance) {
      gaps.push({
        kind: 'theme-mismatch',
        subject: m.file,
        detail: `nome diz "claro" mas a imagem é escura (possível captura trocada)`,
        measured: `luminância ${m.luminance.toFixed(1)} < ${rules.darkMaxLuminance}`,
      });
    }
  }

  // R2 — o tema precisa MUDAR entre o par
  const porPar = new Map<string, PixelMeasurement[]>();
  for (const m of legiveis) {
    const chave = pairKey(m.file);
    const lista = porPar.get(chave) ?? [];
    lista.push(m);
    porPar.set(chave, lista);
  }

  for (const [chave, grupo] of porPar) {
    const claro = grupo.find((m) => themeOfName(m.file) === 'claro');
    const escuro = grupo.find((m) => themeOfName(m.file) === 'escuro');
    if (!claro || !escuro || claro.luminance === undefined || escuro.luminance === undefined) continue;

    const delta = Math.abs(claro.luminance - escuro.luminance);
    if (delta < rules.themeDeltaMin) {
      gaps.push({
        kind: 'theme-not-applied',
        subject: chave,
        detail: `o par claro/escuro quase não difere: o tema pode não ter sido aplicado`,
        measured: `${claro.file}=${claro.luminance.toFixed(1)} · ${escuro.file}=${escuro.luminance.toFixed(1)} · Δ=${delta.toFixed(1)} < ${rules.themeDeltaMin}`,
      });
    }
  }

  // R3 — recorte declarado não pode estar claro no tema escuro
  for (const m of legiveis) {
    if (themeOfName(m.file) !== 'escuro') continue;
    for (const [nome, reg] of Object.entries(rules.regions)) {
      const medida = m.regions[nome];
      if (!medida) continue;
      if (medida.lightRatio > reg.maxLightInDark) {
        gaps.push({
          kind: 'region-light-in-dark',
          subject: `${m.file} · região ${nome}${reg.label ? ` (${reg.label})` : ''}`,
          detail: `recorte claro no tema escuro: componente pode estar sem tema`,
          measured: `${(medida.lightRatio * 100).toFixed(1)}% de pixels claros > ${(reg.maxLightInDark * 100).toFixed(0)}%`,
        });
      }
    }
  }

  return { enabled: true, measured: measurements, gaps, warnings };
}

/** Renderiza o resultado para o laudo. */
export function renderPixels(report: PixelReport): string {
  if (!report.enabled) return '_Verificação de pixel desligada (o alvo não declarou `visual.pixels`)._';

  const l: string[] = [];
  l.push(
    report.gaps.length === 0
      ? `✅ **Pixel:** ${report.measured.length} captura(s) medida(s), nenhuma inconsistência`
      : `⛔ **Pixel:** ${report.gaps.length} inconsistência(s) em ${report.measured.length} captura(s)`,
  );

  if (report.gaps.length > 0) {
    l.push('');
    l.push('| Regra | Item | Medição |');
    l.push('| :--- | :--- | :--- |');
    for (const g of report.gaps) l.push(`| ${g.kind} | \`${g.subject}\` | ${g.measured} |`);
  }

  if (report.warnings.length > 0) {
    l.push('');
    for (const w of report.warnings) l.push(`- ⚠️ ${w}`);
  }

  return l.join('\n');
}
