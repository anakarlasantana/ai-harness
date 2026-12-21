#!/usr/bin/env node
/**
 * check-spec-formats.mjs — o harness lê a spec e o plano nos DOIS formatos.
 *
 * Achado ao rodar o fluxo da US 70691 (21/12/2026): a spec do harness
 * (`requisito.md`) com plano no formato do Kiro (`tasks.md`) quebrava em dois
 * pontos — `ai ops demand briefing` dava ENOENT em `requirements.md` e `ai plan
 * verify` dizia "`tarefas.md` não existe". E o parser de cabeçalho só aceitava
 * repositório com um prefixo de produto fixo no código.
 *
 * Prova com fixture de nome neutro:
 *  - briefing lê `requisito.md` (tipo, critérios, task filha → repo pelo contrato);
 *  - plan verify lê `tasks.md` (checklist do Kiro): tarefas, cobertura, fronteira;
 *    tarefa "(sem código)" fica fora; arquivo da própria spec não vira escopo;
 *  - mutação: tarefa que mistura produto e teste reprova; CA órfão reprova;
 *  - `**Repos:**` aceita qualquer nome de repositório (genérico).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-specfmt-'));
const { parseHeader } = await import(path.join(RAIZ, 'dist', 'spec', 'KiroSpec.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};
const ai = (cwd, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

const ws = mkdtempSync(path.join(tmpdir(), 'harness-specfmt-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ demands: { ado: { defaultRepoByPrefix: { Web: 'loja-web' } } } }),
  'utf8',
);
const pasta = path.join(ws, 'spec', '9001-tela-x');
mkdirSync(pasta, { recursive: true });
writeFileSync(
  path.join(pasta, 'requisito.md'),
  [
    '---',
    'id: "9001"',
    'titulo: Tela X',
    'tipo: User Story',
    'origem: US 9001; task [Web] 9002',
    'estado: skeleton',
    '---',
    '',
    '## Critérios de aceite',
    '',
    '- **CA-1** — When abre, the sistema shall mostrar X.',
    '  prova: `unit:loja-web/src/x.spec.ts`',
    '- **CA-2** — When fecha, the sistema shall limpar X.',
    '  prova: `unit:loja-web/src/x.spec.ts`',
    '',
  ].join('\n'),
  'utf8',
);
const plano = (tarefas) => writeFileSync(path.join(pasta, 'tasks.md'), `# Tasks\n\n${tarefas.join('\n')}\n`, 'utf8');
plano([
  '- [x] **T-0 — Spike (sem código).** Ver o comportamento.',
  '- [x] **T-1 — Teste (RED).** Criar `src/x.spec.ts`. Cobre CA-1, CA-2.',
  '- [x] **T-2 — Implementar (GREEN).** Criar `src/x.ts` (`requisito.md` §1). Cobre CA-1, CA-2.',
]);

const b = ai(ws, 'ops', 'demand', 'briefing', '9001');
ok('briefing lê requisito.md (sem ENOENT)', b.status === 0 && !/ENOENT/.test(b.stderr + b.stdout), (b.stderr || '').slice(0, 200));
ok('briefing: tipo vem do front', /tipo: \*\*User Story\*\*/.test(b.stdout));
ok('briefing: critérios do requisito', /## Critérios \(2\)/.test(b.stdout));
ok('briefing: task filha → repo pelo contrato do alvo', /#9002 \[Web\] → loja-web/.test(b.stdout), b.stdout.slice(0, 400));

let v = JSON.parse(ai(ws, 'plan', 'verify', '9001', '--json').stdout || '{}');
const tarefas = v.plano?.tarefas ?? v.tarefas ?? [];
ok('plan verify lê tasks.md do Kiro', tarefas.length === 2, JSON.stringify(v).slice(0, 300));
ok('tarefa "(sem código)" fica fora do plano', !tarefas.some((t) => t.id === 'T-0'));
ok('T-1 é teste, T-2 é produto', tarefas.find((t) => t.id === 'T-1')?.fronteira === 'teste' && tarefas.find((t) => t.id === 'T-2')?.fronteira === 'produto');
ok('arquivo da própria spec não vira escopo', !JSON.stringify(tarefas).includes('requisito.md'));
const bloqueios = () => JSON.stringify(v.bloqueios ?? v.laudo?.bloqueios ?? v);
ok('plano íntegro: sem bloqueio', !/mistura|órfão|não existe/.test(bloqueios()), bloqueios().slice(0, 300));

plano([
  '- [x] **T-1 — Teste e código juntos.** Criar `src/x.spec.ts` e `src/x.ts`. Cobre CA-1.',
]);
v = JSON.parse(ai(ws, 'plan', 'verify', '9001', '--json').stdout || '{}');
ok('mutação: produto e teste na mesma tarefa reprova', /mistura produto e teste/.test(bloqueios()), bloqueios().slice(0, 300));
ok('mutação: CA sem tarefa reprova (órfão)', /CA-2: nenhuma tarefa cobre/.test(bloqueios()));

const h = parseHeader('# X\n\n**Repos:** `loja-api`, `loja-web`\n');
ok('Repos entre crases: qualquer nome', JSON.stringify(h.repos) === '["loja-api","loja-web"]', JSON.stringify(h.repos));
ok('Repos sem crases: tokens com forma de repo', JSON.stringify(parseHeader('**Repos:** app.api e app.web (API)\n').repos) === '["app.api","app.web"]');

rmSync(ws, { recursive: true, force: true });
if (falhas.length === 0) {
  console.log('\ncheck-spec-formats: tudo ok');
  process.exit(0);
}
console.error('  FAIL spec-formats:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
