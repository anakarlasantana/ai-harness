#!/usr/bin/env node
/**
 * check-spec-draft.mjs — OFF-003: contextualizacao/planejamento paralelos da spec.
 *
 * Prova (sem chamar modelo; fixtures em mkdtemp; 0 credito):
 *   CA-1  `spec new <id> "<t>" --card <n>` anexa o briefing do card + licoes + baseline;
 *         sem `--card` o requisito fica como antes (so mapa direcional);
 *   CA-2  `spec draft <id> --dry-run` recebe o contexto comum (o requisito com o
 *         briefing) no system prompt e anuncia o fan-out paralelo da etapa spec;
 *   CA-3  `gravarAbordagemNaSpec` grava `## Abordagem` no requisito (idempotente);
 *   CA-5  o prompt do orquestrador (Kiro e Cline) tem a regra "Pedido novo";
 *   mutacao: prompt sem a regra -> reprova; sem `--card` -> briefing ausente.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-specdraft-'));
process.env.HARNESS_OFFICE_DISABLED = '1';

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-specdraft-'));
mkdirSync(path.join(ws, '.harness', 'cards'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, knowledge: { enabled: false }, umbrella: { enabled: false } }),
  'utf8',
);
writeFileSync(
  path.join(ws, '.harness', 'cards', '73736.json'),
  JSON.stringify({
    id: '73736',
    type: 'Improvement',
    title: 'Ajustar o filtro',
    tags: ['ui'],
    areaPath: 'App\\Area',
    iterationPath: 'Sprint-1',
    children: [{ id: '73737', title: '[backend] Tarefa' }],
    criterios: [{ id: 'CA-1', texto: 'When X, the system shall Y.', prova: 'unit:a.spec.ts' }],
  }),
  'utf8',
);

/** Roda o CLI no workspace; `--dir` só é aceito por alguns subcomandos (spec new/list…). */
const rodar = (args, comDir = false) => {
  const argv = comDir ? [...args, '--dir', ws] : args;
  try {
    return { code: 0, out: execFileSync(process.execPath, [CLI, ...argv], { cwd: ws, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (err) {
    return { code: err.status ?? 1, out: String(err.stdout ?? '') + String(err.stderr ?? '') };
  }
};
const specDirOf = (id) => {
  const d = path.join(ws, 'spec');
  return existsSync(d) ? readdirSync(d).find((n) => n.startsWith(`${id}-`)) : undefined;
};
const requisitoOf = (id) => readFileSync(path.join(ws, 'spec', specDirOf(id) ?? '', 'requisito.md'), 'utf8');

// ── CA-1: `spec new --card` anexa o briefing (deterministico, sem modelo) ─────
{
  const r = rodar(['spec', 'new', '73736', 'Ajustar o filtro', '--card', '73736'], true);
  ok('CA-1: spec new --card sai 0', r.code === 0, r.out.slice(-200));
  const texto = requisitoOf('73736');
  ok('CA-1: requisito tem o briefing do card', /## Contexto do card \(73736\)/.test(texto), texto.slice(-200));
  ok('CA-1: briefing traz o tipo e a task filha', /Improvement/.test(texto) && /#73737/.test(texto));
  ok('CA-1: briefing traz o criterio com prova', /CA-1 → unit:a\.spec\.ts/.test(texto));
}

// ── CA-2 (mutacao): sem --card o requisito nao ganha briefing ─────────────────
{
  const r = rodar(['spec', 'new', '74000', 'Sem card'], true);
  ok('CA-2 (mutacao): spec new sem --card sai 0', r.code === 0);
  const texto = requisitoOf('74000');
  ok('CA-2 (mutacao): sem --card nao ha Contexto do card', !/## Contexto do card/.test(texto));
}

// ── CA-3: `gravarAbordagemNaSpec` grava `## Abordagem` (idempotente) ──────────
{
  const reg = await import(path.join(RAIZ, 'dist', 'cli', 'command-registry.js'));
  reg.gravarAbordagemNaSpec(ws, '73736', 'Abordagem v1: opcao A', 'requisito.md');
  let texto = requisitoOf('73736');
  ok('CA-3: requisito ganha ## Abordagem', /## Abordagem/.test(texto) && /Abordagem v1/.test(texto));
  reg.gravarAbordagemNaSpec(ws, '73736', 'Abordagem v2: opcao B', 'requisito.md');
  texto = requisitoOf('73736');
  ok(
    'CA-3: idempotente (substitui a secao, nao duplica)',
    (texto.match(/^## Abordagem$/gm) ?? []).length === 1 && /Abordagem v2/.test(texto) && !/Abordagem v1/.test(texto),
  );
}

// ── CA-2: `spec draft --dry-run` recebe o contexto comum e anuncia o fan-out ──
{
  const r = rodar(['spec', 'draft', '73736', 'escrever os CA', '--dry-run']);
  ok('CA-2: spec draft --dry-run sai 0', r.code === 0, r.out.slice(-300));
  ok('CA-2: system prompt contem o briefing do card (contexto comum)', /Contexto do card \(73736\)/.test(r.out));
  ok(
    'CA-2: anuncia o fan-out da etapa spec (paralelo, 3 especialistas)',
    /FAN-OUT \(paralelo\): primary=project-manager.*\[context-gatherer.*, risk-analyst.*, test-engineer/.test(r.out),
    r.out.slice(0, 300),
  );
}

// ── CA-5: regra "Pedido novo" no prompt do orquestrador (Kiro e Cline) ───────
{
  const { KiroAgentSync } = await import(path.join(RAIZ, 'dist', 'context', 'KiroAgentSync.js'));
  const { ClineAgentSync } = await import(path.join(RAIZ, 'dist', 'context', 'ClineAgentSync.js'));
  const agents = { catalog: ['m'], byStage: { code: { agent: 'developer', model: 'm', tier: 'fast' } } };
  const kiro = new KiroAgentSync(agents, { workspaceRoot: ws }).plan().find((f) => f.name.endsWith('orchestrator'));
  const kiroTxt = kiro?.promptFile?.content ?? '';
  ok('CA-5: prompt do orquestrador (Kiro) tem "Pedido novo"', /Pedido novo/.test(kiroTxt) && /spec draft/.test(kiroTxt), kiroTxt.slice(0, 120));
  ok('CA-5: prompt do orquestrador (Kiro) manda parar para aprovacao', /pare/i.test(kiroTxt) && /ai spec approve/.test(kiroTxt));
  const clineTxt = new ClineAgentSync(agents, {}, { workspaceRoot: ws }).orchestratorPrompt();
  ok('CA-5: prompt do orquestrador (Cline) tem "Pedido novo"', /Pedido novo/.test(clineTxt) && /spec draft/.test(clineTxt));
  ok('CA-5 (mutacao): texto sem a regra reprova o asserto', !/Pedido novo/.test('spec -> plan -> code'));
}

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-spec-draft: tudo ok');
  process.exit(0);
}
console.error('  FAIL spec-draft:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);

