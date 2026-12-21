#!/usr/bin/env node
/**
 * check-change-packet.mjs — etapa de julgamento recebe o que julgar (US 70691).
 *
 * Antes: `ai build review <task> --dry-run` mandava ao modelo um pedido vazio
 * (sem diff, sem critério). Prova com repositório git de fixture (nome neutro):
 *  - `--spec` põe os critérios e a prova declarada; o repo sai da task filha
 *    pelo contrato (`demands.ado.defaultRepoByPrefix`);
 *  - o diff traz staged, não staged e arquivo novo; teto por arquivo corta;
 *  - mutação: sem repo resolvível, a etapa falha alto em vez de julgar no vazio.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-packet-'));
const { buildChangePacket } = await import(path.join(RAIZ, 'dist', 'context', 'ChangePacket.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-packet-'));
const repo = path.join(ws, 'loja-web');
mkdirSync(repo, { recursive: true });
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' });
git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
writeFileSync(path.join(repo, 'a.ts'), 'export const a = 1;\n'); writeFileSync(path.join(repo, 'b.ts'), 'export const b = 1;\n');
git('add', '.'); git('commit', '-qm', 'base');
writeFileSync(path.join(repo, 'a.ts'), 'export const a = 2;\n'); git('add', 'a.ts');           // staged
writeFileSync(path.join(repo, 'b.ts'), 'export const b = 2;\n');                                // não staged
writeFileSync(path.join(repo, 'novo.ts'), `export const n = '${'x'.repeat(300)}';\n`);          // novo
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({
  provider: 'kiro',
  repos: { 'loja-web': { path: repo } },
  demands: { ado: { defaultRepoByPrefix: { Web: 'loja-web' } } },
}));
const spec = path.join(ws, 'spec', '9100-tela');
mkdirSync(spec, { recursive: true });
writeFileSync(path.join(spec, 'requisito.md'), '---\nid: "9100"\ntitulo: Tela\ntipo: User Story\norigem: task [Web] 9101\nestado: aprovado\n---\n\n## Critérios de aceite\n\n- **CA-1** — When abre, the sistema shall mostrar.\n  prova: `unit:loja-web/a.spec.ts`\n- **CA-2** — When fecha, the sistema shall limpar.\n');

const p = buildChangePacket({ repoDir: repo, repoName: 'loja-web', maxPerFile: 120 });
ok('pacote lista staged, não staged e novo', ['a.ts', 'b.ts', 'novo.ts'].every((f) => p.files.includes(f)), JSON.stringify(p.files));
const pCheio = buildChangePacket({ repoDir: repo, repoName: 'loja-web' });
ok('pacote traz o patch do staged e do não staged', pCheio.text.includes('+export const a = 2;') && pCheio.text.includes('+export const b = 2;'));
ok('teto por arquivo corta e marca', p.truncated && /cortado/.test(p.text));

writeFileSync(path.join(spec, 'design.md'), '# Desenho\n\n6. **FAB.** sobe acima do overlay com a modal aberta (intencional).\n');
writeFileSync(path.join(ws, 'vitest.txt'), 'Test Files  3 passed (3)\n      Tests  42 passed (42)\n');
const r = spawnSync(process.execPath, [CLI, 'build', 'review', 'T-1', '--spec', '9100', '--dry-run', '--evidence', 'vitest.txt', 'nao-existe.txt'], { cwd: ws, encoding: 'utf8' });
const saida = `${r.stdout}${r.stderr}`;
ok('review --spec --dry-run roda', r.status === 0, saida.slice(-300));
ok('repo resolvido pela task filha do contrato', /pacote de evidência: loja-web \(child-card\)/.test(saida), saida.slice(0, 300));
ok('critérios e prova declarada no pedido ao modelo', saida.includes('**CA-1**') && saida.includes('`unit:loja-web/a.spec.ts`') && /CA-2[^\n]*\n\s+prova declarada: \*\*nenhuma\*\*/.test(saida));
ok('diff no pedido ao modelo', saida.includes('+export const a = 2;'));
ok('evidência de execução anexada ao pedido', saida.includes('## Verificação já executada') && saida.includes('Tests  42 passed (42)'));
ok('mutação: evidência inexistente não conta', /nao-existe\.txt`: \*\*não encontrado\*\*/.test(saida));
ok('decisões de desenho da spec no pedido, marcadas como intencionais', saida.includes('## Decisões de desenho') && saida.includes('sobe acima do overlay') && /intencional/.test(saida));

writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ provider: 'kiro', repos: {} }));
const sem = spawnSync(process.execPath, [CLI, 'build', 'review', 'T-1', '--spec', '9100', '--dry-run'], { cwd: ws, encoding: 'utf8' });
ok('mutação: sem repo resolvível a etapa falha alto', sem.status !== 0 && /não sei qual repositório julgar/.test(`${sem.stdout}${sem.stderr}`), `${sem.status} ${(sem.stderr || sem.stdout).slice(-200)}`);

rmSync(ws, { recursive: true, force: true });
if (falhas.length === 0) { console.log('\ncheck-change-packet: tudo ok'); process.exit(0); }
console.error('  FAIL change-packet:'); for (const f of falhas) console.error(`       - ${f}`); process.exit(1);
