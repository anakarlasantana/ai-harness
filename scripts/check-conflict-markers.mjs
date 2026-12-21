#!/usr/bin/env node
/**
 * check-conflict-markers.mjs — `ai verify ready` reprova com marcador de conflito
 * em arquivo alterado, antes de rodar o comando do alvo (lição da US 70691).
 *
 * Prova com repositório git de fixture (nome neutro):
 *  - sem marcador: o scan não acha nada e o comando do alvo roda;
 *  - mutação negativa: marcador de `git stash pop` num arquivo staged reprova
 *    e o comando do alvo NÃO roda;
 *  - marcador em repo declarado em `repos.<nome>.path` também conta;
 *  - `=======` sozinho (sublinhado Markdown) não é falso positivo.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-conflict-'));
const { scanConflictMarkers } = await import(path.join(RAIZ, 'dist', 'verify', 'ConflictMarkerScan.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-conflict-'));
const repo = path.join(ws, 'app-web');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
for (const d of [ws, repo]) {
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q');
  git(d, 'config', 'user.email', 't@t');
  git(d, 'config', 'user.name', 't');
}
const marca = path.join(ws, 'rodou.txt');
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({
    repos: { 'app-web': { path: repo } },
    verification: { readiness: { command: `node -e "require('fs').writeFileSync('${marca}','x')"` } },
  }),
  'utf8',
);
writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n', 'utf8');
writeFileSync(path.join(repo, 'LEIAME.md'), 'Título\n=======\n', 'utf8');
git(repo, 'add', '.');
git(repo, 'commit', '-qm', 'base');
const ready = () => spawnSync(process.execPath, [CLI, 'verify', 'ready'], { cwd: ws, encoding: 'utf8' });

ok('sem alteração: nenhum marcador', scanConflictMarkers(ws, { 'app-web': { path: repo } }).length === 0);
writeFileSync(path.join(repo, 'LEIAME.md'), 'Outro título\n=======\n', 'utf8');
ok('`=======` sozinho (Markdown) não é falso positivo', scanConflictMarkers(ws, { 'app-web': { path: repo } }).length === 0);
let r = ready();
ok('sem marcador: o comando do alvo roda', r.status === 0 && existsSync(marca), `${r.status} ${r.stderr.slice(0, 200)}`);
rmSync(marca, { force: true });

writeFileSync(path.join(repo, 'a.ts'), '<<<<<<< Updated upstream\nexport const a = 1;\n=======\nexport const a = 2;\n>>>>>>> Stashed changes\n', 'utf8');
git(repo, 'add', 'a.ts');
const achados = scanConflictMarkers(ws, { 'app-web': { path: repo } });
ok('mutação: marcador staged em repo declarado é achado', achados.length === 3 && achados[0].file === 'a.ts' && achados[0].repo === 'app-web', JSON.stringify(achados));
r = ready();
ok('mutação: `ai verify ready` reprova (exit 1)', r.status === 1, String(r.status));
ok('mutação: a mensagem aponta arquivo e linha', /app-web\/a\.ts: linha\(s\) 1, 3, 5/.test(`${r.stdout}${r.stderr}`), `${r.stdout}${r.stderr}`.slice(0, 300));
ok('mutação: o comando do alvo não roda', !existsSync(marca));

rmSync(ws, { recursive: true, force: true });
if (falhas.length === 0) {
  console.log('\ncheck-conflict-markers: tudo ok');
  process.exit(0);
}
console.error('  FAIL conflict-markers:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
