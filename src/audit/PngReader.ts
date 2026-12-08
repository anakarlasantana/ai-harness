import zlib from 'node:zlib';

/**
 * PngReader — lê um PNG em TypeScript puro, sem dependência.
 *
 * POR QUE NÃO USAR UMA BIBLIOTECA: o harness não pode exigir `sharp`,
 * `canvas` ou Python na máquina do alvo. O `node:zlib` é nativo e o formato
 * PNG é simples: assinatura + chunks + IDAT comprimido com deflate.
 *
 * O QUE ELE NÃO FAZ: JPEG, interlaced (Adam7) e 16-bit. Nesses casos devolve
 * `unsupported` **com motivo** — nunca reprova por não saber ler. Reprovar o
 * alvo por limitação do leitor seria o oposto do que o portão deve fazer.
 */

export interface PngImage {
  width: number;
  height: number;
  /** Canais por pixel (3 = RGB, 4 = RGBA). */
  channels: number;
  /** Bytes por linha (sem o filtro). */
  stride: number;
  /** Pixels descomprimidos e desfiltrados, row-major. */
  data: Buffer;
}

export type PngResult =
  | { ok: true; image: PngImage }
  | { ok: false; reason: string };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Chunk {
  type: string;
  data: Buffer;
}

/** Percorre os chunks do arquivo (sem CRC — não precisamos validar integridade). */
function readChunks(buf: Buffer): Chunk[] {
  const chunks: Chunk[] = [];
  let offset = 8;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end > buf.length) break;
    chunks.push({ type, data: buf.subarray(start, end) });
    offset = end + 4; // + CRC
    if (type === 'IEND') break;
  }

  return chunks;
}

/** Desfaz o filtro de linha do PNG (0=None, 1=Sub, 2=Up, 3=Average, 4=Paeth). */
function unfilter(raw: Buffer, width: number, height: number, channels: number): Buffer {
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const linha = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const atual = out.subarray(y * stride, (y + 1) * stride);
    const anterior = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;

    for (let x = 0; x < stride; x++) {
      const bruto = linha[x] ?? 0;
      const a = x >= channels ? (atual[x - channels] ?? 0) : 0;
      const b = anterior ? (anterior[x] ?? 0) : 0;
      const c = anterior && x >= channels ? (anterior[x - channels] ?? 0) : 0;

      let valor: number;
      switch (filter) {
        case 0:
          valor = bruto;
          break;
        case 1:
          valor = bruto + a;
          break;
        case 2:
          valor = bruto + b;
          break;
        case 3:
          valor = bruto + Math.floor((a + b) / 2);
          break;
        case 4: {
          // Paeth
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const preditor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          valor = bruto + preditor;
          break;
        }
        default:
          valor = bruto;
      }
      atual[x] = valor & 0xff;
    }
  }

  return out;
}

/** Lê um PNG do buffer. */
export function readPng(buf: Buffer): PngResult {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) {
    return { ok: false, reason: 'não é PNG (assinatura inválida)' };
  }

  const chunks = readChunks(buf);
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr || ihdr.data.length < 13) return { ok: false, reason: 'sem IHDR' };

  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const bitDepth = ihdr.data[8] ?? 8;
  const colorType = ihdr.data[9] ?? 2;
  const interlace = ihdr.data[12] ?? 0;

  if (interlace === 1) return { ok: false, reason: 'PNG entrelaçado (Adam7) não suportado' };
  if (bitDepth !== 8) return { ok: false, reason: `bit depth ${bitDepth} não suportado (só 8)` };

  // 0=cinza, 2=RGB, 3=paleta, 4=cinza+alfa, 6=RGBA
  let channels: number;
  if (colorType === 2) channels = 3;
  else if (colorType === 6) channels = 4;
  else if (colorType === 0) channels = 1;
  else if (colorType === 4) channels = 2;
  else return { ok: false, reason: `color type ${colorType} (paleta) não suportado` };

  const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  if (idat.length === 0) return { ok: false, reason: 'sem IDAT' };

  let raw: Buffer;
  try {
    raw = zlib.inflateSync(idat);
  } catch (err) {
    return { ok: false, reason: `deflate inválido: ${(err as Error).message}` };
  }

  const esperado = height * (width * channels + 1);
  if (raw.length < esperado) {
    return { ok: false, reason: `dados truncados (${raw.length} < ${esperado})` };
  }

  return {
    ok: true,
    image: { width, height, channels, stride: width * channels, data: unfilter(raw, width, height, channels) },
  };
}
