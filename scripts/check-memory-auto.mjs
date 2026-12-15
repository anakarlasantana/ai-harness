#!/usr/bin/env node
/**
 * check-memory-auto.mjs — memória automática por sessão (hook Stop do Kiro).
 *
 * PROVA (HU 70154): a conclusão ficou só no chat e nada foi gravado. O
 * `memory auto` lê os artefatos da auditoria e grava sozinho o que virou
 * artefato (achado com rootCause → lição candidata; bug fechado → lição),
 * idempotente por hash.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { hashArtefatos, jaProcessado, marcarProcessado, achadosParaLicao, lerAchados } = await import(
  path.join(RAIZ, 'dist', 'memory', 'SessionAuto.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const tmp = mkdtempSync(path.join(tmpdir(), 'check-memory-auto-'));
try {
  const audit = path.join(tmp, 'qa-harness', 'auditorias', '99999');
  mkdirSync(audit, { recursive: true });
  writeFileSync(path.join(audit, 'laudo.md'), '# laudo\n');
  writeFileSync(
    path.join(audit, 'achados.json'),
    JSON.stringify([
      { title: 'plano nao era criado antes de gerar', where: 'src/x/Modal.vue', origin: 'produto', rootCause: 'fieldValueId so existe depois da primeira edicao' },
      { title: 'sem causa registrada', where: 'src/y.ts', origin: 'produto' },
      { title: 'origem ambiente nao vira licao', where: 'src/z.ts', origin: 'ambiente', rootCause: 'dado do ambiente' },
    ]),
  );

  // lerAchados: tolera array, {findings}, {achados}
  ok('lerAchados: array', lerAchados(audit).length === 3);
  const alt = path.join(tmp, 'alt');
  mkdirSync(alt, { recursive: true });
  writeFileSync(path.join(alt, 'achados.json'), JSON.stringify({ findings: [{ title: 'a', rootCause: 'causa de teste' }] }));
  ok('lerAchados: {findings}', lerAchados(alt).length === 1);
  writeFileSync(path.join(alt, 'achados.json'), JSON.stringify({ achados: [{ title: 'b' }] }));
  ok('lerAchados: {achados}', lerAchados(alt).length === 1);

  // achadosParaLicao: só produto com causa >= 8 chars
  const alvos = achadosParaLicao(audit);
  ok('achadosParaLicao: só o que tem causa e origem produto', alvos.length === 1 && alvos[0].title.includes('plano'), JSON.stringify(alvos.map((a) => a.title)));

  // hash: muda quando o artefato muda
  const h1 = hashArtefatos(audit);
  ok('hash: determinístico', hashArtefatos(audit) === h1);
  writeFileSync(path.join(audit, 'laudo.md'), '# laudo v2\n');
  const h2 = hashArtefatos(audit);
  ok('hash: muda quando o artefato muda', h2 !== h1);

  // idempotência: jaProcessado antes/depois de marcar
  ok('idempotência: antes de marcar = false', jaProcessado(tmp, '99999', h2) === false);
  marcarProcessado(tmp, '99999', h2);
  ok('idempotência: depois de marcar = true', jaProcessado(tmp, '99999', h2) === true);
  ok('idempotência: hash antigo não é o processado', jaProcessado(tmp, '99999', h1) === false);
  ok('estado gravado em .harness/state/memory-auto.json', existsSync(path.join(tmp, '.harness', 'state', 'memory-auto.json')));

  // gravarCandidatos: lesson → lessons.capture (incompleta), baseline → baseline.add
  const { gravarCandidatos } = await import(path.join(RAIZ, 'dist', 'memory', 'SessionAuto.js'));
  const chamadas = { lessons: 0, baseline: 0 };
  const r = gravarCandidatos(
    tmp,
    '99999',
    [
      { kind: 'lesson', sintoma: 's', causaRaiz: 'c' },
      { kind: 'baseline', repo: 'sin.frontend', ferramenta: 'test', match: '19 failed' },
      { kind: 'lesson' }, // inválido: sem sintoma → ignora
    ],
    {
      lessons: { capture: () => { chamadas.lessons += 1; return { id: 'L', repetida: false }; } },
      baseline: { add: () => { chamadas.baseline += 1; return { id: 'K', repetida: false }; } },
    },
  );
  ok('gravarCandidatos: lesson gravada', chamadas.lessons === 1 && r.gravadas.includes('L'));
  ok('gravarCandidatos: baseline gravada', chamadas.baseline === 1 && r.gravadas.includes('K'));
  ok('gravarCandidatos: candidato inválido não derruba', r.gravadas.length === 2);

  // ── saída de ferramenta (snyk-backend.txt) → KB do pré-existente ──────────
  const { capturarBaselineDeSaidas, sbSaidas, ferramentaDoArquivo, repoDoArquivo } = await import(
    path.join(RAIZ, 'dist', 'memory', 'SessionAuto.js')
  );
  ok('ferramentaDoArquivo: snyk-backend.txt → snyk', ferramentaDoArquivo('snyk-backend.txt') === 'snyk');
  ok('ferramentaDoArquivo: typecheck-x.txt → typecheck', ferramentaDoArquivo('typecheck-x.txt') === 'typecheck');
  ok('repoDoArquivo: snyk-backend.txt casa pelo nome', repoDoArquivo('snyk-backend.txt', ['sin.backend', 'sin.frontend']) === 'sin.backend');

  const auditSnyk = path.join(tmp, 'aud-snyk');
  mkdirSync(auditSnyk, { recursive: true });
  writeFileSync(
    path.join(auditSnyk, 'snyk-backend.txt'),
    'Tested 309 dependencies for known issues, found 1 issue, 1 vulnerable path.\\n' +
      '  Upgrade pdfmake@0.2.23 to pdfmake@0.3.14 to fix\\n' +
      '  ✗ Use of Cache ... [Medium Severity] ... in pdfmake@0.2.23\\n',
  );
  const sigS = sbSaidas(auditSnyk, ['sin.backend']);
  ok('sbSaidas: extrai `1 issues` e `pdfmake@0.2.23`', sigS.some((s) => s.key === '1 issues') && sigS.some((s) => s.key === 'pdfmake@0.2.23'), JSON.stringify(sigS.map((s) => s.key)));
  ok('sbSaidas: NÃO usa o alvo do upgrade (0.3.14) como assinatura', !sigS.some((s) => s.key === 'pdfmake@0.3.14'));

  const adds = [];
  const rb = capturarBaselineDeSaidas(
    auditSnyk,
    ['sin.backend'],
    { add: (i) => { adds.push(i); return { id: 'KB-T', repetida: false }; } },
    { id: '70154', expiraEm: '2026-12-29' },
  );
  ok('capturarBaselineDeSaidas: grava 2 KB (1 issues + pdfmake)', rb.gravadas.length === 2, JSON.stringify(rb));
  ok('capturarBaselineDeSaidas: prova aponta o txt', adds.every((a) => a.prova === '70154/snyk-backend.txt:1'));
  ok('capturarBaselineDeSaidas: ferramenta=snyk e repo=sin.backend', adds.every((a) => a.ferramenta === 'snyk' && a.repo === 'sin.backend'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (falhas.length > 0) {
  console.error(`\ncheck-memory-auto: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-memory-auto: tudo ok');
