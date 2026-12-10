#!/usr/bin/env node
/**
 * check-audit-cli.mjs — o ciclo roda de ponta a ponta num workspace TEMPORÁRIO.
 *
 * Os outros checks exercitam as funções; este exercita o que o usuário digita.
 * Foi escrito depois de um bug real: a pasta de evidencias era resolvida com
 * caminho relativo errado e a captura "desaparecia" — o portão reprovava um
 * alvo que tinha a evidência. Função certa com caminho errado continua errado.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-cli-'));
// Layout único (ADR 0003): a auditoria mora em qa-harness/auditorias/<ID>/.
// O `.harness/` continua existindo para o contrato e o estado do agente.
const auditDir = path.join(ws, 'qa-harness', 'auditorias', '999');
const evidDir = path.join(auditDir, 'evidencias');
mkdirSync(auditDir, { recursive: true });
mkdirSync(evidDir, { recursive: true });
mkdirSync(path.join(ws, '.harness'), { recursive: true });

writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({
    workspaceRoot: ws,
    audit: {
      visual: {
        themes: ['claro', 'escuro'],
        widths: [1366],
        inspection: { file: 'inspecao.md', minChars: 40 },
      },
    },
  }),
);

writeFileSync(
  path.join(auditDir, 'plano-testes.md'),
  [
    '# Plano',
    '',
    '## 3. Mapa de impacto',
    '',
    '| Área | CT |',
    '| --- | --- |',
    '| `/x` (rota) | CT-001 |',
    '',
    '## 5. Casos de teste',
    '',
    '| ID | Caso | Tipo | Requisito |',
    '| --- | --- | --- | --- |',
    '| CT-001 | lista com 7 colunas | UI | R1 |',
    '',
  ].join('\n'),
);

/** Roda o CLI e devolve saída + código de saída (o exit é contrato do hook). */
function ai(...args) {
  try {
    const stdout = execFileSync('node', [CLI, 'verify', 'audit', '999', ...args], {
      cwd: ws,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out: stdout };
  } catch (err) {
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

// ── plano ───────────────────────────────────────────────────────────────────
// O plano só se executa depois da implementação (ADR 0001 §8): sem sinal de
// código, o `--plan` recusa. Aqui provamos as duas metades da regra.
const semImpl = ai('--plan');
ok(
  '--plan recusa sem implementação detectada',
  semImpl.code === 1 && /não executado/.test(semImpl.out),
  semImpl.out.trim(),
);
ok('--plan explica o motivo da recusa', /ainda não está no código/.test(semImpl.out), semImpl.out.trim());

const plano = ai('--plan', '--sem-implementacao');
ok('--plan lê o plano do alvo', plano.code === 0 && /1 caso\(s\)/.test(plano.out), plano.out.trim());

// ── pacote ─────────────────────────────────────────────────────────────────
// `--pacote` entrega a auditoria em qa-harness/pacotes/<ID>/ (molde do time):
// documentos/, prints/ e HTML único com as imagens embutidas.
// Antes: sem sinal de implementação ele RECUSA — é a regra (ADR 0001 §8).
const pacoteSemImpl = ai('--pacote');
ok(
  '--pacote recusa sem implementação detectada',
  pacoteSemImpl.code === 1 && /não gerado/.test(pacoteSemImpl.out),
  pacoteSemImpl.out.trim().slice(-160),
);

// Sinal de execução registrada: agora o pacote pode ser gerado.
writeFileSync(
  path.join(auditDir, 'resultado-ct.json'),
  JSON.stringify([{ ct: 'CT-001', status: 'pass', evidence: 'execucao.log:1' }]),
);

const pacote = ai('--pacote');
ok('--pacote sai com 0', pacote.code === 0, pacote.out.trim().slice(-200));

const raizPacote = path.join(ws, 'qa-harness', 'auditorias', '999', 'pacote');
ok('--pacote cria a pasta do pacote', existsSync(raizPacote), raizPacote);
ok('--pacote cria documentos/', existsSync(path.join(raizPacote, 'documentos')));
ok('--pacote cria prints/', existsSync(path.join(raizPacote, 'prints')));
ok('--pacote cria o HTML de evidências', existsSync(path.join(raizPacote, 'evidencias-999.html')));
ok('--pacote cria o LEIA-ME.md', existsSync(path.join(raizPacote, 'LEIA-ME.md')));
ok(
  '--pacote copia o plano para documentos/',
  existsSync(path.join(raizPacote, 'documentos', 'plano-de-testes.md')),
);
const semCaptura = ai('--visual-matrix');
ok('--visual-matrix sem captura reprova (exit 1)', semCaptura.code === 1, String(semCaptura.code));
ok('--visual-matrix diz qual CT falta', /CT-001/.test(semCaptura.out));

// ── captura em UM tema: reprova; nos DOIS: passa ───────────────────────────
writeFileSync(path.join(evidDir, 'ct-001-lista-claro.png'), 'png');
writeFileSync(
  path.join(evidDir, 'inspecao.md'),
  '| Captura | CT | O que se vê | OK |\n| --- | --- | --- | --- |\n' +
    '| `ct-001-lista-claro.png` | CT-001 | lista com sete colunas, total de registros e paginação visível no rodapé | ok |\n' +
    '| `ct-001-lista-escuro.png` | CT-001 | lista no tema escuro em 1366, sem corte, com contraste legível nos títulos | ok |\n',
);
const umTema = ai('--visual-matrix');
ok('--visual-matrix com só um tema reprova', umTema.code === 1, String(umTema.code));
ok('reprovação cita o tema faltando', /escuro/.test(umTema.out), umTema.out.trim().slice(-200));

writeFileSync(path.join(evidDir, 'ct-001-lista-escuro.png'), 'png');
const doisTemas = ai('--visual-matrix');
ok(
  '--visual-matrix com claro+escuro encontra as capturas',
  /2\/2 captura/.test(doisTemas.out) || doisTemas.code === 0,
  doisTemas.out.trim().slice(-200),
);

// ── portão: reprova sem execução registrada; a captura NÃO é mais o problema ─
const portao = ai('--gate');
ok('--gate reprova (exit 1)', portao.code === 1, String(portao.code));
ok(
  '--gate já não acusa captura faltando (o bug do caminho)',
  !/CT de UI sem nenhuma captura/.test(portao.out),
  portao.out.trim(),
);
ok('--gate acusa a execução ausente', /execu[cç][aã]o registrada/.test(portao.out), portao.out.trim());

// ── with execucoes.log: portão passa a depender só do que falta ────────────
writeFileSync(path.join(auditDir, 'execucoes.log'), '-- rodada 1\nexec 1 2026-12-08T10:00:00Z grep= exit=0 counted=sim\n');
const portao2 = ai('--gate');
ok(
  '--gate com execução registrada não acusa execução',
  !/execu[cç][aã]o registrada/.test(portao2.out),
  portao2.out.trim(),
);

// ── laudo: nunca dá approved com caso inconclusivo ─────────────────────────
const laudo = ai('--laudo');
ok('--laudo grava o arquivo', laudo.code === 0 && /laudo em/.test(laudo.out), laudo.out.trim());
ok(
  '--laudo NUNCA decide approved com portão pendente',
  !/decisão: approved\b/.test(laudo.out),
  laudo.out.trim(),
);
ok(
  '--laudo decide changes_required quando o portão reprova',
  /decisão: changes_required/.test(laudo.out),
  laudo.out.trim(),
);
ok(
  '--laudo explica o motivo pelo portão (não pelo produto)',
  /pendência\(s\) no portão/.test(laudo.out),
  laudo.out.trim(),
);

// ── expectativas: exit 2 é o contrato do hook ──────────────────────────────
const bloqueado = ai('--expectations', 'git commit -m "x"');
ok('--expectations bloqueia com exit 2', bloqueado.code === 2, String(bloqueado.code));
ok('--expectations diz o motivo', /BLOQUEADO/.test(bloqueado.out), bloqueado.out.trim());

const liberado = ai('--expectations', 'git commit -m "x"', '--authorized', 'commit');
ok('--expectations libera com autorização', liberado.code === 0, String(liberado.code));
ok('--expectations registra o escopo', /escopo commit/.test(liberado.out), liberado.out.trim());

const forcado = ai('--expectations', 'git push --force origin x', '--authorized', 'push,push');
ok('push --force continua bloqueado mesmo autorizado', forcado.code === 2, String(forcado.code));

// ── estado ──────────────────────────────────────────────────────────────────
const estado = ai('--state');
ok('--state grava em .harness/state', estado.code === 0 && /estado/.test(estado.out), estado.out.trim());
const segundo = ai('--state');
ok('--state é idempotente (não falha na segunda vez)', segundo.code === 0, segundo.out.trim());

// ── pixel: desligado por default, ligado mede de verdade ───────────────────
const semPixel = ai('--visual-matrix');
ok('pixel desligado não aparece no relatório', !/Pixel:/.test(semPixel.out), semPixel.out.trim().slice(-120));

// copia duas capturas reais (clara e escura) para o workspace temporário
const PRINTS = '/home/sn-387116/Downloads/pacote-qa-59076/prints';
const { copyFileSync } = await import('node:fs');
if (existsSync(path.join(PRINTS, '01-lista-claro.png'))) {
  copyFileSync(path.join(PRINTS, '01-lista-claro.png'), path.join(evidDir, 'ct-001-lista-claro.png'));
  copyFileSync(path.join(PRINTS, '02-lista-escuro-1366.png'), path.join(evidDir, 'ct-001-lista-escuro.png'));

  // liga a medição no contrato
  const contrato = JSON.parse(readFileSync(path.join(ws, '.harness', 'context.json'), 'utf8'));
  contrato.audit.visual.pixels = { enabled: true };
  writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify(contrato));

  const comPixel = ai('--visual-matrix');
  ok('pixel ligado mede as capturas', /Pixel:.*medida/.test(comPixel.out), comPixel.out.trim().slice(-200));
  ok(
    'pixel ligado não acusa captura legítima',
    comPixel.code === 0,
    comPixel.code === 0 ? '' : comPixel.out.trim().slice(-400),
  );

  // mutação: renomeia a clara como escura → tem de reprovar com exit 1
  copyFileSync(path.join(PRINTS, '01-lista-claro.png'), path.join(evidDir, 'ct-001-lista-escuro.png'));
  const trocada = ai('--visual-matrix');
  ok('mutação pixel: captura clara nomeada escura reprova', trocada.code === 1, String(trocada.code));
  ok('mutação pixel: cita theme-mismatch', /theme-mismatch/.test(trocada.out), trocada.out.trim().slice(-200));
  ok('mutação pixel: traz a medição', /luminância \d/.test(trocada.out), trocada.out.trim().slice(-200));
}

rmSync(ws, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-cli: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-cli: tudo ok');
