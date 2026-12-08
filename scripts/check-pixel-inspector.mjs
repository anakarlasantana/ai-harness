#!/usr/bin/env node
/**
 * check-pixel-inspector.mjs — medir imagem sem ver, com ZERO falso positivo.
 *
 * Fixture: as 21 capturas de uma auditoria real. O critério é duro: as 21 são
 * legítimas, então o inspetor **não pode** acusar nenhuma. Depois, mutação:
 * trocar o nome de uma captura claro↔escuro TEM de reprovar.
 *
 * Se este check começar a acusar imagem boa, o valor do recurso é negativo —
 * o auditor desliga o check e a verificação morre.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { readPng } = await import(path.join(RAIZ, 'dist', 'audit', 'PngReader.js'));
const { measureImage, evaluatePixels, renderPixels, themeOfName, pairKey, DEFAULT_PIXEL_RULES } =
  await import(path.join(RAIZ, 'dist', 'audit', 'PixelInspector.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const PRINTS = process.env.HARNESS_PRINTS_DIR ?? '/home/sn-387116/Downloads/pacote-qa-59076/prints';
const REGRAS = { ...DEFAULT_PIXEL_RULES, enabled: true };

// ── decoder PNG ────────────────────────────────────────────────────────────
if (!existsSync(PRINTS)) {
  console.log(`  skip: prints ausentes (${PRINTS})`);
} else {
  const arquivos = readdirSync(PRINTS).filter((f) => /\.png$/i.test(f)).sort();
  ok(`prints encontrados (${arquivos.length})`, arquivos.length === 21, String(arquivos.length));

  const primeiro = readPng(readFileSync(path.join(PRINTS, arquivos[0] ?? '')));
  ok('decoder lê o primeiro PNG', primeiro.ok === true, primeiro.ok ? '' : primeiro.reason);
  if (primeiro.ok) {
    ok('largura 1920', primeiro.image.width === 1920, String(primeiro.image.width));
    ok('altura 1080', primeiro.image.height === 1080, String(primeiro.image.height));
    ok('3 canais (RGB)', primeiro.image.channels === 3, String(primeiro.image.channels));
    ok('dados desfiltrados com tamanho certo', primeiro.image.data.length === 1920 * 1080 * 3);
  }

  // arquivo que não é PNG é recusado com motivo (nunca lança)
  const naoPng = readPng(Buffer.from('nao sou png'));
  ok('não-PNG é recusado com motivo', naoPng.ok === false && (naoPng.reason ?? '').includes('PNG'), JSON.stringify(naoPng));

  // ── medição das 21 ──────────────────────────────────────────────────────
  const medidas = arquivos.map((f) => measureImage(f, path.join(PRINTS, f), REGRAS));
  const legiveis = medidas.filter((m) => m.status === 'ok');
  ok('todas as 21 foram lidas', legiveis.length === 21, `${legiveis.length}/21`);

  const escuros = legiveis.filter((m) => themeOfName(m.file) === 'escuro');
  const claros = legiveis.filter((m) => themeOfName(m.file) === 'claro');
  const semTema = legiveis.filter((m) => themeOfName(m.file) === null);
  ok('reconhece as 6 capturas escuras', escuros.length === 6, String(escuros.length));
  ok('reconhece as 11 capturas claras', claros.length === 11, String(claros.length));
  ok('4 capturas sem tema no nome (não são exigidas em par)', semTema.length === 4, String(semTema.length));

  // ← O TESTE QUE IMPORTA: nenhuma imagem legítima pode virar lacuna
  const relatorio = evaluatePixels(medidas, REGRAS);
  ok(
    'ZERO falso positivo nas 21 capturas legítimas',
    relatorio.gaps.length === 0,
    JSON.stringify(relatorio.gaps.map((g) => `${g.kind}:${g.subject}`)),
  );
  ok('nenhum aviso de não-medido', relatorio.warnings.length === 0, JSON.stringify(relatorio.warnings));

  // separação real: escuro bem abaixo, claro bem acima. A folga é 79 com estes
  // dados (porque há tela clara com modal escurecendo a média) — o limiar do
  // contrato precisa caber nela com margem.
  const maxEscuro = Math.max(...escuros.map((m) => m.luminance ?? 0));
  const minClaro = Math.min(...claros.map((m) => m.luminance ?? 0));
  const folga = minClaro - maxEscuro;
  console.log(`       escuro max=${maxEscuro.toFixed(1)} · claro min=${minClaro.toFixed(1)} (folga ${folga.toFixed(1)})`);
  ok('separação claro/escuro existe e é grande (>70)', folga > 70, folga.toFixed(1));
  ok(
    'limiar default fica DENTRO da folga real (sem falso positivo)',
    maxEscuro < DEFAULT_PIXEL_RULES.darkMaxLuminance && minClaro > DEFAULT_PIXEL_RULES.lightMinLuminance,
    `escuro ${maxEscuro.toFixed(1)} < ${DEFAULT_PIXEL_RULES.darkMaxLuminance} · claro ${minClaro.toFixed(1)} > ${DEFAULT_PIXEL_RULES.lightMinLuminance}`,
  );
  ok(
    'limiar default tem margem dos dois lados (>40)',
    DEFAULT_PIXEL_RULES.darkMaxLuminance - maxEscuro > 40 &&
      minClaro - DEFAULT_PIXEL_RULES.lightMinLuminance > 10,
    `margem escuro ${(DEFAULT_PIXEL_RULES.darkMaxLuminance - maxEscuro).toFixed(1)} · claro ${(minClaro - DEFAULT_PIXEL_RULES.lightMinLuminance).toFixed(1)}`,
  );

  // ── mutação 1: R1 — captura com nome trocado ────────────────────────────
  const trocada = medidas.map((m) =>
    m.file === '01-lista-claro.png' ? { ...m, file: '01-lista-escuro.png' } : m,
  );
  const r1 = evaluatePixels(trocada, REGRAS);
  ok(
    'mutação R1: captura clara nomeada "escuro" reprova',
    r1.gaps.some((g) => g.kind === 'theme-mismatch'),
    JSON.stringify(r1.gaps.map((g) => g.kind)),
  );
  ok(
    'mutação R1: a lacuna traz a medição',
    r1.gaps.find((g) => g.kind === 'theme-mismatch')?.measured.includes('luminância') === true,
    JSON.stringify(r1.gaps[0]),
  );

  // ── mutação 2: R2 — par que não muda de tema ────────────────────────────
  // Cenário real do defeito: a captura "escuro" saiu igual à "claro" (o tema não
  // foi aplicado). Isso dispara R1 (nome diz escuro, imagem clara) E R2 (o par
  // não difere) — as duas são verdade, e o relatório mostra as duas.
  const mesmoTema = medidas.map((m) =>
    m.file === '02-lista-escuro-1366.png'
      ? { ...m, luminance: 246.4 }
      : m,
  );
  const r2 = evaluatePixels(mesmoTema, REGRAS);
  ok(
    'mutação R2: par sem diferença de tema reprova',
    r2.gaps.some((g) => g.kind === 'theme-not-applied'),
    JSON.stringify(r2.gaps.map((g) => `${g.kind}:${g.subject}`)),
  );
  ok(
    'mutação R2: o par sem diferença também é incoerente com o nome (R1)',
    r2.gaps.some((g) => g.kind === 'theme-mismatch'),
    JSON.stringify(r2.gaps.map((g) => g.kind)),
  );
  ok(
    'mutação R2: a lacuna traz as duas luminâncias',
    /\d+\.\d+ · .*=\d+\.\d+/.test(r2.gaps.find((g) => g.kind === 'theme-not-applied')?.measured ?? ''),
    r2.gaps.find((g) => g.kind === 'theme-not-applied')?.measured,
  );

  // ── mutação 3: R3 — região branca no escuro (o caso do P2-2) ────────────
  const regiaoModal = { modal: { x: 0.3, y: 0.3, w: 0.4, h: 0.4, maxLightInDark: 0.5, label: 'modal' } };
  const comRegiao = arquivos.map((f) => measureImage(f, path.join(PRINTS, f), { ...REGRAS, regions: regiaoModal }));
  const r3ok = evaluatePixels(comRegiao, { ...REGRAS, regions: regiaoModal });
  ok(
    'R3 com recorte real: modal escuro NÃO é lacuna',
    !r3ok.gaps.some((g) => g.kind === 'region-light-in-dark'),
    JSON.stringify(r3ok.gaps.map((g) => g.kind)),
  );

  // simula o defeito P2-2: região do modal branca no escuro
  const simulado = comRegiao.map((m) =>
    m.file === '05-modal-conhecimentos-escuro.png'
      ? { ...m, regions: { modal: { luminance: 250, lightRatio: 0.95 } } }
      : m,
  );
  const r3 = evaluatePixels(simulado, { ...REGRAS, regions: regiaoModal });
  ok(
    'mutação R3: modal branco no escuro reprova',
    r3.gaps.some((g) => g.kind === 'region-light-in-dark'),
    JSON.stringify(r3.gaps.map((g) => g.kind)),
  );
  ok(
    'mutação R3: cita a região e o percentual',
    (r3.gaps.find((g) => g.kind === 'region-light-in-dark')?.measured ?? '').includes('%'),
  );

  // ── desligado por default: não mede nada ────────────────────────────────
  const desligado = evaluatePixels(medidas, DEFAULT_PIXEL_RULES);
  ok('desligado por default (o alvo decide)', desligado.enabled === false);
  ok('desligado não gera lacuna', desligado.gaps.length === 0);
  ok('relatório diz que está desligado', renderPixels(desligado).includes('desligada'));

  // ── JPEG/ilegível vira AVISO, nunca lacuna ──────────────────────────────
  const ilegivel = [...medidas, { file: 'x.jpg', status: 'unsupported', reason: 'não é PNG', regions: {} }];
  const comIlegivel = evaluatePixels(ilegivel, REGRAS);
  ok('arquivo ilegível não vira lacuna', !comIlegivel.gaps.some((g) => g.subject === 'x.jpg'));
  ok('arquivo ilegível vira aviso', comIlegivel.warnings.some((w) => w.includes('x.jpg')));

  // ── par claro/escuro é reconhecido ─────────────────────────────────────
  ok('themeOfName lê escuro', themeOfName('02-lista-escuro-1366.png') === 'escuro');
  ok('themeOfName lê claro', themeOfName('01-lista-claro.png') === 'claro');
  ok('themeOfName devolve null sem tema', themeOfName('screenshot.png') === null);
  ok(
    'pairKey ignora tema, largura e prefixo',
    pairKey('02-lista-escuro-1366.png') === pairKey('01-lista-claro.png'),
    `${pairKey('02-lista-escuro-1366.png')} vs ${pairKey('01-lista-claro.png')}`,
  );

  // ── render ──────────────────────────────────────────────────────────────
  ok('render de sucesso usa ✅', renderPixels(relatorio).startsWith('✅'));
  ok('render com lacuna usa ⛔', renderPixels(r1).startsWith('⛔'));
}

if (falhas.length > 0) {
  console.error(`\ncheck-pixel-inspector: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-pixel-inspector: tudo ok');
