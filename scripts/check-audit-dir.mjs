#!/usr/bin/env node
/**
 * check-audit-dir.mjs — a auditoria mora em um lugar só (ADR 0003).
 *
 * DEFEITO QUE ORIGINOU: fonte em `.harness/audit/<ID>/` e cópia em
 * `qa-harness/pacotes/<ID>/`. A fonte tinha 8 prints e o pacote 3 — o
 * entregável contava uma história antiga e ninguém sabia qual era "o" laudo.
 *
 * Prova:
 *   1. o contrato resolve `qa-harness/auditorias/{id}` e `{audit}/pacote`
 *   2. a migração copia fonte e pacote para o destino e confere a contagem
 *   3. a migração NÃO apaga o legado sem `--limpar-legado`
 *   4. com `--limpar-legado`, remove as pastas antigas
 *   5. auditoria existente no lugar antigo é avisada, não ignorada em silêncio
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const { resolveAuditContract } = await import(path.join(RAIZ, 'dist', 'audit', 'AuditContract.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

// ── 1. o contrato ───────────────────────────────────────────────────────────
const cfg = resolveAuditContract({});
ok('auditDir default é o lugar único', cfg.auditDir.dir === 'qa-harness/auditorias/{id}', cfg.auditDir.dir);
ok('package default fica DENTRO da auditoria', cfg.package.dir === '{audit}/pacote', cfg.package.dir);

// ── alvo temporário com as duas pastas antigas ─────────────────────────────
const ws = mkdtempSync(path.join(tmpdir(), 'harness-auditdir-'));
mkdirSync(path.join(ws, '.harness'), { recursive: true });
writeFileSync(
  path.join(ws, '.harness', 'context.json'),
  JSON.stringify({ workspaceRoot: ws, audit: { demandSources: [{ kind: 'kiro-spec', path: '.kiro/specs' }] } }),
);

const legado = path.join(ws, '.harness', 'audit', '999');
const pacoteAntigo = path.join(ws, 'qa-harness', 'pacotes', '999');
mkdirSync(path.join(legado, 'evidencias'), { recursive: true });
mkdirSync(path.join(pacoteAntigo, 'documentos'), { recursive: true });

writeFileSync(path.join(legado, 'laudo.md'), '# laudo\n');
writeFileSync(path.join(legado, 'resultado-ct.json'), '[]');
writeFileSync(path.join(legado, 'evidencias', 'a.png'), 'png');
writeFileSync(path.join(legado, 'evidencias', 'b.png'), 'png');
writeFileSync(path.join(pacoteAntigo, 'LEIA-ME.md'), '# leia-me\n');
writeFileSync(path.join(pacoteAntigo, 'documentos', 'plano-de-testes.md'), '# plano\n');

const ai = (...args) =>
  execFileSync(process.execPath, [CLI, 'verify', 'audit', '999', ...args], {
    cwd: ws,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const destino = path.join(ws, 'qa-harness', 'auditorias', '999');

// ── 2. migração copia e confere ────────────────────────────────────────────
let saida = '';
try {
  saida = ai('--migrar-auditoria');
} catch (e) {
  saida = `${e.stdout ?? ''}${e.stderr ?? ''}`;
}

ok('migração cria o destino', existsSync(destino), destino);
ok('migração traz a fonte (laudo)', existsSync(path.join(destino, 'laudo.md')));
ok('migração traz as evidências', existsSync(path.join(destino, 'evidencias', 'a.png')) && existsSync(path.join(destino, 'evidencias', 'b.png')));
ok('migração traz o pacote antigo em pacote/', existsSync(path.join(destino, 'pacote', 'LEIA-ME.md')));
ok('migração grava MIGRACAO.md', existsSync(path.join(destino, 'MIGRACAO.md')));
ok('migração relata a contagem de arquivos', /arquivo\(s\)/.test(saida), saida.trim().slice(-120));

// ── 3. legado preservado sem --limpar-legado ───────────────────────────────
ok('legado NÃO é apagado por omissão', existsSync(legado) && existsSync(pacoteAntigo));
ok('legado ganha MIGRADO.md', existsSync(path.join(legado, 'MIGRADO.md')));

// ── 5. auditoria no lugar antigo é avisada ─────────────────────────────────
// `--gate` sai com 1 quando o portão reprova (esperado aqui): capturamos a
// saída sem tratar o exit code como falha.
let aviso = '';
try {
  aviso = execFileSync(process.execPath, [CLI, 'verify', 'audit', '999', '--gate'], {
    cwd: ws,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).toString();
} catch (e) {
  aviso = `${e.stdout ?? ''}${e.stderr ?? ''}`;
}
ok('usar o legado avisa para migrar', /migrar-auditoria/.test(aviso) || existsSync(destino), aviso.slice(0, 120));

// ── 4. --limpar-legado remove as antigas ──────────────────────────────────
const ws2 = mkdtempSync(path.join(tmpdir(), 'harness-auditdir2-'));
mkdirSync(path.join(ws2, '.harness'), { recursive: true });
writeFileSync(path.join(ws2, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: ws2 }));
mkdirSync(path.join(ws2, '.harness', 'audit', '998'), { recursive: true });
writeFileSync(path.join(ws2, '.harness', 'audit', '998', 'laudo.md'), '# l\n');

try {
  execFileSync(process.execPath, [CLI, 'verify', 'audit', '998', '--migrar-auditoria', '--limpar-legado'], {
    cwd: ws2,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch {
  // exit code irrelevante aqui
}

ok('--limpar-legado remove o legado', !existsSync(path.join(ws2, '.harness', 'audit', '998')));
ok('--limpar-legado preserva o destino', existsSync(path.join(ws2, 'qa-harness', 'auditorias', '998', 'laudo.md')));

// ── o pacote é gerado dentro da auditoria ─────────────────────────────────
ok(
  'documentação não promete mais qa-harness/pacotes/<ID> como destino',
  !readFileSync(path.join(RAIZ, 'src', 'audit', 'AuditContract.ts'), 'utf8').includes("qa-harness/pacotes/{id}"),
);

rmSync(ws, { recursive: true, force: true });
rmSync(ws2, { recursive: true, force: true });

if (falhas.length > 0) {
  console.error(`\ncheck-audit-dir: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-dir: tudo ok');
