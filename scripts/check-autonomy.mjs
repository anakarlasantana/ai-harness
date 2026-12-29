#!/usr/bin/env node
/**
 * check-autonomy.mjs — o harness aprova sozinho QUANDO o alvo autoriza (AUD-008).
 *
 * DEFEITO QUE ORIGINOU: o fluxo parava em `ai spec approve` / `ai plan approve`
 * (TTY humano). O agente não conseguia levar a demanda do card ao PR sem alguém
 * digitando. A regra (opt-in do alvo): `autonomy.enabled: true` no
 * `.harness/context.json` → `--auto` faz o gate de máquina decidir.
 *
 * Prova:
 *   1. sem `autonomy.enabled` → `autoAllowed` recusa; com → libera;
 *   2. `applyAutoApproval` grava `aprovado_origem: auto` + `aprovado_sha`;
 *   3. `ai spec approve --auto` (sem TTY) aprova quando o alvo autoriza;
 *   4. mutação: sem `autonomy.enabled`, `--auto` reprova (exit != 0).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MON-007 CA-6: isola o monitor central (antes gravava flow@AUD-Y no log real).
process.env.HARNESS_HOME ??= mkdtempSync(path.join(tmpdir(), 'harness-home-autonomy-'));
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { autoAllowed } = await import(path.join(RAIZ, 'dist', 'spec', 'Autonomy.js'));
const { applyAutoApproval } = await import(path.join(RAIZ, 'dist', 'spec', 'HumanApproval.js'));
const { readSpecDocument } = await import(path.join(RAIZ, 'dist', 'spec', 'SpecDocument.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. autoAllowed ───────────────────────────────────────────────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-autonomy-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
mkdirSync(path.join(ws, 'spec', 'AUD-X'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, demands: { specDir: 'spec' } }),
  'utf8',
);
ok('sem autonomy.enabled -> --auto bloqueado', autoAllowed(ws, true).ok === false, String(autoAllowed(ws, true).ok));
ok('sem --auto -> bloqueado (mesmo com autonomy)', autoAllowed(ws, false).ok === false);

writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, autonomy: { enabled: true } }),
  'utf8',
);
ok('autonomy.enabled -> --auto liberado', autoAllowed(ws, true).ok === true);

// ── 2. applyAutoApproval grava o rastro ──────────────────────────────────────
const req = path.join(ws, 'spec', 'AUD-X', 'requisito.md');
writeFileSync(
  req,
  ['---', 'id: "AUD-X"', 'titulo: "x"', 'estado: skeleton', '---', '', '## História', 'x', '', '## Critérios de aceite', '', '- **CA-1** — When x, the system shall y.', '  prova: `unit:x.spec.ts`', '', '## Não-objetivos', 'x', ''].join('\n'),
  'utf8',
);
const doc = readSpecDocument(path.join(ws, 'spec', 'AUD-X'));
applyAutoApproval(doc, { motivo: 'DoR verde' });
const lido = readFileSync(req, 'utf8');
ok('applyAutoApproval: estado aprovado', /estado: aprovado/.test(lido), lido.slice(0, 200));
ok('applyAutoApproval: origem auto', /aprovado_origem: auto/.test(lido), lido.slice(0, 400));
ok('applyAutoApproval: aprovado_sha presente', /aprovado_sha: [0-9a-f]{8}/.test(lido));

// ── 3. CLI `ai spec approve --auto` sem TTY (CI/agente) ─────────────────────
const req2 = path.join(ws, 'spec', 'AUD-Y');
mkdirSync(req2, { recursive: true });
writeFileSync(
  path.join(req2, 'requisito.md'),
  ['---', 'id: "AUD-Y"', 'titulo: "y"', 'estado: skeleton', '---', '', '## História', 'y', '', '## Critérios de aceite', '', '- **CA-1** — When y, the system shall z.', '  prova: `unit:y.spec.ts`', '', '## Não-objetivos', 'y', ''].join('\n'),
  'utf8',
);
writeFileSync(path.join(ws, 'y.spec.ts'), 'x', 'utf8');

const rodar = (args) => {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ws,
      encoding: 'utf8',
      env: { ...process.env, CI: '1' }, // sem TTY + marca de agente
      stdio: 'pipe',
    });
    return { status: 0, out };
  } catch (err) {
    return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
};

const r1 = rodar(['spec', 'approve', 'AUD-Y', '--auto']);
ok('CLI --auto (autonomy.enabled) aprova', r1.status === 0, r1.out.slice(-200));
ok('CLI --auto: frontmatter tem origem auto', /aprovado_origem: auto/.test(readFileSync(path.join(req2, 'requisito.md'), 'utf8')));

// ── 4. mutação: sem autonomy.enabled, --auto reprova ─────────────────────────
writeFileSync(path.join(ws, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws }), 'utf8');
const req3 = path.join(ws, 'spec', 'AUD-Z');
mkdirSync(req3, { recursive: true });
writeFileSync(
  path.join(req3, 'requisito.md'),
  readFileSync(path.join(req2, 'requisito.md'), 'utf8').replace('AUD-Y', 'AUD-Z').replace('estado: aprovado', 'estado: skeleton'),
  'utf8',
);
const r2 = rodar(['spec', 'approve', 'AUD-Z', '--auto']);
ok('mutação: sem autonomy.enabled, --auto reprova', r2.status !== 0, `status=${r2.status}`);
ok('mutação: spec continua skeleton', /estado: skeleton/.test(readFileSync(path.join(req3, 'requisito.md'), 'utf8')));

rmSync(ws, { recursive: true, force: true });

// ── 5. "eu aprovo a spec; depois o resto é auto" ──────────────────────────
const { specApproved } = await import(path.join(RAIZ, 'dist', 'spec', 'Autonomy.js'));
const { resolveAuthorization } = await import(path.join(RAIZ, 'dist', 'audit', 'AuthorizationFile.js'));

const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-autonomy2-'));
mkdirSync(path.join(ws2, '.harness'), { recursive: true });
mkdirSync(path.join(ws2, 'spec', 'AUD-S'), { recursive: true });
writeFileSync(path.join(ws2, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws2 }), 'utf8');
const reqS = path.join(ws2, 'spec', 'AUD-S', 'requisito.md');
const specAprovado = ['---', 'id: "AUD-S"', 'estado: aprovado', '---', '', '## História', 'x', ''].join('\n');
const specSkeleton = ['---', 'id: "AUD-S"', 'estado: skeleton', '---', '', '## História', 'x', ''].join('\n');
writeFileSync(reqS, specAprovado, 'utf8');
ok('spec aprovada -> flag --auto liberada mesmo sem autonomy.enabled', autoAllowed(ws2, true, 'AUD-S').ok === true);
ok('spec aprovada -> specApproved true', specApproved(ws2, 'AUD-S') === true);
const auth = resolveAuthorization({ stateDir: path.join(ws2, '.harness', 'state'), scope: 'remote-write', specApproved: autoAllowed(ws2, true, 'AUD-S').ok === true, isTTY: false, env: { CI: '1' } });
// PHASE-01A U1 (D3, AUD-003): spec aprovada NÃO concede escopo (invertido).
ok('spec aprovada -> remote-write NÃO autorizado (ausente)', auth.source === 'ausente' && !auth.scopes.includes('remote-write'), auth.source);

// mutação: spec skeleton + sem autonomy -> nada liberado
writeFileSync(reqS, specSkeleton, 'utf8');
ok('mutação: spec skeleton + sem autonomy -> --auto bloqueado', autoAllowed(ws2, true, 'AUD-S').ok === false);
const authNeg = resolveAuthorization({ stateDir: path.join(ws2, '.harness', 'state'), scope: 'remote-write', specApproved: autoAllowed(ws2, true, 'AUD-S').ok === true, isTTY: false, env: { CI: '1' } });
ok('mutação: spec skeleton -> autenticação ausente', authNeg.source === 'ausente', authNeg.source);
rmSync(ws2, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-autonomy: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-autonomy: tudo ok');
