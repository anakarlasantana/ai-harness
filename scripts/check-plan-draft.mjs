#!/usr/bin/env node
/**
 * check-plan-draft.mjs — OFF-003 CA-4: o `plan draft` usa a `## Abordagem` e o
 * fan-out do `plan` (inclui `estimation-analyst` quando a etapa declara).
 *
 * Prova (0 credito; fixture em mkdtemp):
 *   - `plan draft <id> --dry-run` recebe o requisito (com `## Abordagem`) no
 *     system prompt (contexto comum) e anuncia o fan-out com `estimation-analyst`;
 *   - `gravarAbordagemNaSpec(..., 'desenho.md', 'Desenho (rascunho)')` grava no desenho.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-plandraft-'));
process.env.HARNESS_OFFICE_DISABLED = '1';

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const ws = mkdtempSync(path.join(tmpdir(), 'harness-plandraft-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, knowledge: { enabled: false }, umbrella: { enabled: false } }),
  'utf8',
);

const rodar = (args) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [CLI, ...args], { cwd: ws, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (err) {
    return { code: err.status ?? 1, out: String(err.stdout ?? '') + String(err.stderr ?? '') };
  }
};
const specDir = () => {
  const d = path.join(ws, 'spec');
  return existsSync(d) ? readdirSync(d)[0] : undefined;
};

// cria a spec e grava a `## Abordagem` (o que o `spec draft` faria)
{
  const r = rodar(['spec', 'new', '75001', 'Plano com abordagem', '--dir', ws]);
  ok('setup: spec new sai 0', r.code === 0, r.out.slice(-200));
  const dir = path.join(ws, 'spec', specDir() ?? '');
  const req = path.join(dir, 'requisito.md');
  writeFileSync(req, `${readFileSync(req, 'utf8')}\n## Abordagem\n\nAbordagem aprovada: opcao B (worker + fila).\n`, 'utf8');
  ok('setup: requisito tem ## Abordagem', /## Abordagem/.test(readFileSync(req, 'utf8')));
}

// ── CA-4: `plan draft --dry-run` usa a Abordagem e o fan-out do plan ────────
{
  const r = rodar(['plan', 'draft', '75001', 'detalhar o plano', '--dry-run']);
  ok('CA-4: plan draft --dry-run sai 0', r.code === 0, r.out.slice(-300));
  ok('CA-4: system prompt contem a ## Abordagem do requisito', /Abordagem aprovada: opcao B/.test(r.out), r.out.slice(0, 200));
  ok(
    'CA-4: fan-out do plan inclui estimation-analyst',
    /FAN-OUT .*estimation-analyst/.test(r.out),
    r.out.split('\n').filter((l) => /FAN-OUT/.test(l)).join(' '),
  );
}

// ── CA-3 (desenho): gravarAbordagemNaSpec grava `## Desenho (rascunho)` ──────
{
  const reg = await import(path.join(RAIZ, 'dist', 'cli', 'command-registry.js'));
  const dir = path.join(ws, 'spec', specDir() ?? '');
  const desenho = path.join(dir, 'desenho.md');
  writeFileSync(desenho, '# Desenho\n', 'utf8');
  reg.gravarAbordagemNaSpec(ws, '75001', 'Desenho rascunho: modulo X', 'desenho.md', 'Desenho (rascunho)');
  const txt = readFileSync(desenho, 'utf8');
  ok('CA-3 (desenho): grava ## Desenho (rascunho) no desenho.md', /## Desenho \(rascunho\)/.test(txt) && /modulo X/.test(txt));
}

rmSync(ws, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-plan-draft: tudo ok');
  process.exit(0);
}
console.error('  FAIL plan-draft:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
