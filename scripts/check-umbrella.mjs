#!/usr/bin/env node
/**
 * check-umbrella.mjs — o guarda-chuva cross-tool não pode ser decorativo.
 *
 * Prova:
 *  1. com `.harness/`, `umbrella sync --emit` gera os arquivos dos provedores
 *     declarados (genérico: o alvo escolhe a lista);
 *  2. `umbrella check` passa depois do sync;
 *  3. mutação negativa: provedor declarado sem o arquivo → check exit 1;
 *  4. sem `.harness/`, o check não exige nada (projeto sem harness não paga);
 *  5. idempotência: sync duas vezes não duplica o bloco (marcadores).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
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

const ws = mkdtempSync(path.join(tmpdir(), 'harness-umbrella-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, umbrella: { enabled: true, providers: ['cline', 'cursor', 'claude'] } }),
  'utf8',
);

const run = (args) => {
  try {
    execFileSync(process.execPath, [CLI, 'ops', 'umbrella', ...args], { cwd: ws, stdio: 'pipe' });
    return 0;
  } catch (err) {
    return err.status ?? 1;
  }
};

// 1. antes do sync, o check reprova (provedores sem arquivo)
ok('check reprova antes do sync', run(['check']) === 1, String(run(['check'])));

// 2. sync --emit gera os arquivos dos provedores declarados
ok('sync --emit roda', run(['sync', '--emit']) === 0);
ok('gerou .clinerules', existsSync(path.join(ws, '.clinerules', 'harness-roteamento.md')));
ok('gerou .cursor/rules', existsSync(path.join(ws, '.cursor', 'rules', 'harness-roteamento.mdc')));
ok('gerou CLAUDE.md', existsSync(path.join(ws, 'CLAUDE.md')));
ok('não gerou provedor não declarado (kiro)', !existsSync(path.join(ws, '.kiro', 'steering', 'harness-roteamento.md')));
ok('check passa depois do sync', run(['check']) === 0, String(run(['check'])));

// 3. o bloco foi marcado (idempotência) e re-sync não duplica
const cline = readFileSync(path.join(ws, '.clinerules', 'harness-roteamento.md'), 'utf8');
ok('bloco tem marcador', cline.includes('harness:umbrella:start'));
run(['sync', '--emit']);
const cline2 = readFileSync(path.join(ws, '.clinerules', 'harness-roteamento.md'), 'utf8');
ok('re-sync não duplica o bloco', (cline2.match(/harness:umbrella:start/g) ?? []).length === 1);

// 4. mutação negativa: apagar um arquivo de provedor reprova
rmSync(path.join(ws, '.clinerules', 'harness-roteamento.md'));
ok('provedor sem arquivo reprova', run(['check']) === 1, String(run(['check'])));

// 5. sem .harness/, o check não exige nada
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-umbrella2-'));
let saida = 0;
try {
  execFileSync(process.execPath, [CLI, 'ops', 'umbrella', 'check'], { cwd: ws2, stdio: 'pipe' });
} catch (err) {
  saida = err.status ?? 1;
}
ok('sem .harness/ o check passa (não exige)', saida === 0, String(saida));

// 6. PHASE-01B U8: avisa quando security.sandbox.chat=required e não veio do lançador
{
  const ws3 = mkdtempSync(path.join(tmpdir(), 'harness-umbrella-u8-'));
  mkdirSync(path.join(ws3, '.harness'), { recursive: true });
  writeFileSync(
    path.join(ws3, '.harness', 'context.json'),
    JSON.stringify({ workspaceRoot: ws3, umbrella: { enabled: true, providers: ['cline'] }, security: { sandbox: { chat: 'required' } } }),
    'utf8',
  );
  let out = '';
  try {
    out = execFileSync(process.execPath, [CLI, 'ops', 'umbrella', 'check'], {
      cwd: ws3,
      encoding: 'utf8',
      env: { ...process.env, HARNESS_SANDBOX: '' },
      stdio: 'pipe',
    });
  } catch (err) {
    out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  }
  ok('U8: sandbox.chat=required sem lançador gera aviso', /sandbox\.chat=required|chat-sandbox/.test(out), out.slice(-200));
  rmSync(ws3, { recursive: true, force: true });
}

rmSync(ws, { recursive: true, force: true });
rmSync(ws2, { recursive: true, force: true });

if (falhas.length === 0) {
  console.log('\ncheck-umbrella: tudo ok');
  process.exit(0);
}
console.error('  FAIL umbrella:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
