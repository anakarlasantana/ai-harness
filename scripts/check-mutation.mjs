#!/usr/bin/env node
/**
 * check-mutation.mjs — BLOCO 5: a tese de validação.
 *
 * Portão que só sabe dizer "ok" é decoração. Este check prova, numa cópia
 * descartável de um workspace REAL de auditoria, que cada evidência removida
 * faz o portão REPROVAR — e que o original passa.
 *
 * É a diferença entre "temos um gate" e "o gate funciona".
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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

const IN = process.env.HARNESS_TARGET ?? '/home/sn-387116/Documents/IN';
const SRC = path.join(IN, '.harness');

if (!readFileSync) throw new Error('sem fs');

/** Cria um workspace temporário com o contrato + a auditoria real copiada. */
function workspace() {
  const dir = mkdtempSync(path.join(tmpdir(), 'harness-mut-'));
  cpSync(path.join(SRC, 'context.json'), path.join(dir, '.harness', 'context.json'), { recursive: true });
  cpSync(path.join(SRC, 'templates'), path.join(dir, '.harness', 'templates'), { recursive: true });
  // PHASE-00 gate: a auditoria mora em `qa-harness/auditorias/<ID>` (ADR 0003,
  // um lugar só). O fixture do IN foi migrado para lá.
  const audit = path.join(dir, 'qa-harness', 'auditorias', '59076');
  // PHASE-00 gate: o fixture foi MIGRADO para qa-harness/auditorias/59076 (o
  // gate de auditoria exige o formato centralizado). Usa o novo se existir.
  const fixtureNovo = path.join(IN, 'qa-harness', 'auditorias', '59076');
  const fixtureAntigo = path.join(SRC, 'audit', '59076');
  const origem = existsSync(fixtureNovo) ? fixtureNovo : fixtureAntigo;
  cpSync(origem, audit, { recursive: true });
  // o contrato do IN aponta workspaceRoot absoluto; aqui corrigimos
  const c = JSON.parse(
    readFileSync(path.join(dir, '.harness', 'context.json'), 'utf8')
      .split('\n')
      .filter((l) => !/^\s*\/\//.test(l))
      .join('\n'),
  );
  c.workspaceRoot = dir;
  writeFileSync(path.join(dir, '.harness', 'context.json'), JSON.stringify(c, null, 2));
  return { dir, audit };
}

function gate(dir) {
  try {
    const out = execFileSync('node', [CLI, 'verify', 'audit', '59076', '--gate'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (err) {
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

const base = workspace();

// ── 22b.0: o estado ORIGINAL (com lacunas reais do pacote) reprova ─────────
const original = gate(base.dir);
ok('workspace real: portão reprova (o pacote tem lacunas)', original.code === 1, String(original.code));
console.log(`       ${(original.out.split('\n')[0] ?? '').trim()}`);

// ── Preparar um workspace SEM lacunas, para testar cada mutação isolada ────
// Declara os `n/a` que o pacote real usou em prosa, mais a evidência de execução.
const limpo = workspace();
const laudoPath = path.join(limpo.audit, 'laudo.md');
const laudoOriginal = readFileSync(laudoPath, 'utf8');

/** Acrescenta `n/a` + resultado por CT + execução, deixando o portão verde. */
function deixarVerde(dir, audit) {
  const plano = path.join(audit, 'plano-testes.md');
  const texto = readFileSync(plano, 'utf8');
  const ids = [...texto.matchAll(/\b(CT-\d{3})\b/g)].map((m) => m[1]);
  const areas = [...texto.matchAll(/^\|\s*`([^`]+)`/gm)].map((m) => m[1]);

  const laudo = readFileSync(path.join(audit, 'laudo.md'), 'utf8');
  // As famílias que o gate de auditoria atual também cobra (pacote, revisores,
  // card, resultado, repo) são dispensadas aqui porque o fixture é só gramática.
  const extras = [
    'pacote: pacote de QA gerado fora do escopo do fixture',
    'review:code-reviewer: fixture sem os 4 revisores',
    'review:security-auditor: fixture sem os 4 revisores',
    'review:architecture-reviewer: fixture sem os 4 revisores',
    'review:test-engineer: fixture sem os 4 revisores',
    'card: fixture sem card.json',
    'resultado: fixture sem resultado-ct.json',
    'repo: fixture sem repo resolvido',
  ];
  const n_a = [
    ...[...new Set([...ids, ...areas])].map((i) => `- n/a ${i}: cobertura conferida no laudo do pacote real de QA`),
    ...extras.map((e) => `- n/a ${e}`),
  ].join('\n');

  writeFileSync(
    path.join(audit, 'laudo.md'),
    laudo.replace(/## Limitações\n[\s\S]*?\n## /, `## Limitações\n${n_a}\n\n## `),
  );
  writeFileSync(path.join(audit, 'execucoes.log'), '-- rodada 1\nexec 1 2026-12-08T10:00:00Z grep= exit=0 counted=sim\n');
}

deixarVerde(limpo.dir, limpo.audit);
const verde = gate(limpo.dir);
ok('workspace com n/a e execução: portão passa', verde.code === 0, `${verde.code}: ${verde.out.split('\n').slice(0, 3).join(' | ')}`);

// ── 22b: cada mutação TEM de reprovar ─────────────────────────────────────
/** Aplica uma mutação numa cópia do workspace "verde" e devolve o gate. */
function comMutacao(nome, mutar) {
  const w = workspace();
  deixarVerde(w.dir, w.audit);
  const antes = gate(w.dir);
  if (antes.code !== 0) {
    falhas.push(`pré-condição falhou para "${nome}": o workspace base não estava verde`);
    rmSync(w.dir, { recursive: true, force: true });
    return antes;
  }
  mutar(w.dir, w.audit);
  const depois = gate(w.dir);
  rmSync(w.dir, { recursive: true, force: true });
  return depois;
}

// M1: apagar a captura de um CT de UI → tema incompleto.
// IMPORTANTE: o workspace "verde" usa `n/a` para tudo — então apagar uma captura
// não muda o portão (a dispensa cobre). O que M1 prova é outra coisa: **sem o
// `n/a`**, a captura faltante reprova. É a versão honesta do teste.
const m1 = comMutacao('sem captura de CT e sem n/a', (_d, a) => {
  const ev = path.join(a, 'evidencias');
  const doPlano = readdirSync(ev).find((f) => /^0[1-9]-/.test(f) && f.endsWith('.png'));
  if (doPlano) unlinkSync(path.join(ev, doPlano));
  // tira o n/a dos CTs de UI (CT-012 em diante, que têm captura)
  const p = path.join(a, 'laudo.md');
  writeFileSync(
    p,
    readFileSync(p, 'utf8')
      .split('\n')
      .filter((l) => !/^- n\/a CT-0(1[2-9]|2\d):/.test(l))
      .join('\n'),
  );
});
ok('mutação M1: captura de CT apagada sem n/a reprova', m1.code === 1, String(m1.code));

// M2: apagar o inspecao.md → capturas não inspecionadas
const m2 = comMutacao('sem inspecao.md', (_d, a) => {
  unlinkSync(path.join(a, 'evidencias', 'inspecao.md'));
});
ok('mutação M2: apagar insp eção reprova', m2.code === 1, String(m2.code));

// M3: remover o resultado de um CT do laudo
const m3 = comMutacao('CT sem resultado', (_d, a) => {
  const p = path.join(a, 'laudo.md');
  writeFileSync(p, readFileSync(p, 'utf8').replace(/CT-00[1-9]/g, 'CT-XXX'));
});
ok('mutação M3: CT sem resultado reprova', m3.code === 1, String(m3.code));

// M4: remover uma seção obrigatória
const m4 = comMutacao('sem seção Portão', (_d, a) => {
  const p = path.join(a, 'laudo.md');
  writeFileSync(p, readFileSync(p, 'utf8').replace(/^## Portão/m, '## Outra coisa'));
});
ok('mutação M4: seção obrigatória ausente reprova', m4.code === 1, String(m4.code));

// M5: terminar perguntando
const m5 = comMutacao('termina perguntando', (_d, a) => {
  const p = path.join(a, 'laudo.md');
  writeFileSync(p, `${readFileSync(p, 'utf8')}\n\nQuer que eu corrija os P2 agora?\n`);
});
ok('mutação M5: laudo termina perguntando reprova', m5.code === 1, String(m5.code));

// M6: uma área do mapa SEM menção no laudo e SEM `n/a` reprova.
// O laudo gerado cita as áreas na seção "Cobertura de impacto" — então a
// dispensa só é necessária para área que o laudo não cita. A prova honesta
// adiciona uma área nova ao plano (que o laudo não conhece).
const m6 = comMutacao('área nova sem CT e sem n/a', (_d, a) => {
  const plano = path.join(a, 'plano-testes.md');
  writeFileSync(
    plano,
    readFileSync(plano, 'utf8').replace(
      /## 3\. Mapa de impacto/,
      '## 3. Mapa de impacto\n\n| `POST /rota-nao-coberta` (rota nova) | mutação | | |',
    ),
  );
});
ok('mutação M6: área sem CT e sem n/a reprova', m6.code === 1, String(m6.code));
ok(
  'mutação M6: a pendência é de impacto',
  /\[impact\]/.test(m6.out) && /rota-nao-coberta/.test(m6.out),
  m6.out.split('\n').filter((l) => l.includes('impact')).slice(0, 2).join(' | ') || m6.out.slice(0, 200),
);

// M7: tema trocado no nome → pixel reprova.
const m7 = comMutacao('tema trocado no nome', (_d, a) => {
  const ev = path.join(a, 'evidencias');
  const claro = readdirSync(ev).find((f) => /-claro\.png$/.test(f));
  if (claro) cpSync(path.join(ev, claro), path.join(ev, 'zz-lista-escuro.png'));
  // descreve a captura nova, para a lacuna ser SÓ do pixel
  const insp = path.join(ev, 'inspecao.md');
  writeFileSync(
    insp,
    `${readFileSync(insp, 'utf8')}| \`zz-lista-escuro.png\` | — | captura criada pela mutação para testar a medição de pixel | ✅ |\n`,
  );
});
ok('mutação M7: captura clara nomeada "escuro" reprova (pixel)', m7.code === 1, String(m7.code));
ok(
  'mutação M7: a lacuna é de pixel (theme-mismatch)',
  /\[pixel\].*theme-mismatch|theme-mismatch/.test(m7.out) || /\[pixel\]/.test(m7.out),
  m7.out.split('\n').filter((l) => l.includes('pixel') || l.includes('theme')).slice(0, 2).join(' | ') ||
    m7.out.slice(0, 200),
);

// M8: remover a execução → portão exige
const m8 = comMutacao('sem execucoes.log', (_d, a) => {
  unlinkSync(path.join(a, 'execucoes.log'));
});
ok('mutação M8: sem execução registrada reprova', m8.code === 1, String(m8.code));

console.log(`\n       8 mutações testadas · ${[m1, m2, m3, m4, m5, m6, m7, m8].filter((m) => m.code === 1).length}/8 reprovaram`);

rmSync(base.dir, { recursive: true, force: true });
rmSync(limpo.dir, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-mutation: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-mutation: tudo ok');
