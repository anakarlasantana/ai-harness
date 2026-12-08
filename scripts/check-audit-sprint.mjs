#!/usr/bin/env node
/**
 * check-audit-sprint.mjs — o gate "branch × sprint" precisa bloquear de verdade.
 *
 * Dois grupos:
 *   A. derivação pura do nome da branch (Iteration Path → feature/sprint-...);
 *   B. um repositório git TEMPORÁRIO com branch atrasada, atualizada e ausente,
 *      provando `behind`/`up-to-date`/`missing` e o `blocks` do contrato.
 *
 * O repo é descartável (mkdtemp) e nunca toca o workspace de ninguém.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { deriveSprintBranch, checkSprintBranch, formatSprintReport } = await import(
  path.join(RAIZ, 'dist', 'audit', 'SprintResolver.js')
);

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── A. derivação pura ────────────────────────────────────────────────────────
const padraoIn = { pattern: 'Sprint-(\\d{4}-\\d{3})', branch: 'feature/sprint-{1}' };

ok(
  'iteration path do IN vira feature/sprint-2026-019',
  deriveSprintBranch('Tribo IN\\Sprint-2026-019', padraoIn) === 'feature/sprint-2026-019',
  String(deriveSprintBranch('Tribo IN\\Sprint-2026-019', padraoIn)),
);
ok('sem iteration path => null', deriveSprintBranch(undefined, padraoIn) === null);
ok(
  'iteration path sem o padrão => null (não inventa branch)',
  deriveSprintBranch('Tribo IN\\Sustentação', padraoIn) === null,
);
ok(
  'sem pattern usa o último segmento normalizado',
  // `Sprint 2026 019` → slug `sprint-2026-019` → `feature/sprint-<slug>`.
  // O "sprint-sprint" é o comportamento correto e é por isso que o IN declara
  // `pattern`: o fallback é literal, não adivinha que a palavra se repete.
  deriveSprintBranch('Tribo IN\\2026-019', {}) === 'feature/sprint-2026-019',
  String(deriveSprintBranch('Tribo IN\\2026-019', {})),
);
ok(
  'template customizado é respeitado',
  deriveSprintBranch('Sprint-2026-019', { pattern: 'Sprint-(\\d{4}-\\d{3})', branch: 'release/{1}' }) ===
    'release/2026-019',
);

// ── B. git de verdade ────────────────────────────────────────────────────────
const repo = mkdtempSync(path.join(tmpdir(), 'harness-sprint-'));
const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: undefined, GIT_COMMITTER_DATE: undefined },
  });

let podeTestarGit = true;
try {
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  // branch da sprint com 3 commits
  git('checkout', '-q', '-b', 'feature/sprint-2026-019');
  for (let i = 1; i <= 3; i++) {
    writeFileSync(path.join(repo, `sprint-${i}.txt`), `${i}\n`);
    git('add', '.');
    git('commit', '-q', '-m', `sprint item ${i}`);
  }
  // branch de trabalho que nasceu antes (1 commit próprio)
  git('checkout', '-q', '-b', 'feature/59076', 'main');
  writeFileSync(path.join(repo, 'hu.txt'), 'hu\n');
  git('add', '.');
  git('commit', '-q', '-m', 'hu work');
} catch (err) {
  podeTestarGit = false;
  falhas.push(`git de teste indisponível: ${err.message}`);
}

if (podeTestarGit) {
  const iterate = 'Tribo IN\\Sprint-2026-019';

  const atrasada = await checkSprintBranch(
    repo,
    { ...padraoIn, whenBehind: 'stop' },
    { iterationPath: iterate, branch: 'feature/59076' },
  );
  ok('branch atrasada => status behind', atrasada.status === 'behind', atrasada.status);
  ok('branch atrasada => behind 3', atrasada.behind === 3, String(atrasada.behind));
  ok('branch atrasada => ahead 1', atrasada.ahead === 1, String(atrasada.ahead));
  ok('branch atrasada => blocks true (whenBehind stop)', atrasada.blocks === true);
  ok(
    'commits faltantes listados para o laudo',
    atrasada.missingCommits.length === 3 && atrasada.missingCommits[0].includes('sprint item'),
    JSON.stringify(atrasada.missingCommits),
  );
  ok('formato marca bloqueio', formatSprintReport(atrasada).startsWith('⛔'), formatSprintReport(atrasada));

  const aviso = await checkSprintBranch(
    repo,
    { ...padraoIn, whenBehind: 'warn' },
    { iterationPath: iterate, branch: 'feature/59076' },
  );
  ok('whenBehind warn => behind mas NÃO bloqueia', aviso.status === 'behind' && aviso.blocks === false);

  const atualizada = await checkSprintBranch(
    repo,
    { ...padraoIn, whenBehind: 'stop' },
    { iterationPath: iterate, branch: 'feature/sprint-2026-019' },
  );
  ok('branch da sprint contra ela mesma => up-to-date', atualizada.status === 'up-to-date', atualizada.status);
  ok('up-to-date não bloqueia', atualizada.blocks === false);

  const ausente = await checkSprintBranch(
    repo,
    { ...padraoIn, whenBehind: 'stop' },
    { iterationPath: iterate, branch: 'feature/nao-existe' },
  );
  ok('branch inexistente => missing (≠ behind)', ausente.status === 'missing', ausente.status);
  ok('missing não bloqueia como atraso', ausente.blocks === false);

  const semSprint = await checkSprintBranch(repo, { ...padraoIn }, { branch: 'feature/59076' });
  ok('sem iteration path => unknown com motivo', semSprint.status === 'unknown' && semSprint.detail.length > 0);
  ok('unknown não bloqueia', semSprint.blocks === false);

  // somente leitura: a árvore de trabalho não muda
  const antes = git('status', '--porcelain');
  await checkSprintBranch(repo, { ...padraoIn }, { iterationPath: iterate, branch: 'feature/59076' });
  ok('git status inalterado (somente leitura)', git('status', '--porcelain') === antes);
  ok('branch atual inalterada', git('rev-parse', '--abbrev-ref', 'HEAD').trim() === 'feature/59076');
}

rmSync(repo, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-sprint: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-sprint: tudo ok');
