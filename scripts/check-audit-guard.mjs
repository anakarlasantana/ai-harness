#!/usr/bin/env node
/**
 * check-audit-guard.mjs — o guard é verificação genérica; o hook do alvo é
 * quem interrompe. Aqui provamos o julgamento, incluindo o que autorização
 * NÃO libera (destrutivo e segredo).
 *
 * 15 comandos proibidos + 5 permitidos + regras de autorização.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  DEFAULT_BLOCK_RULES,
  compileRules,
  detectAction,
  authorizationCovers,
  evaluateCommand,
  parseAuthorizationPhrase,
} = await import(path.join(RAIZ, 'dist', 'audit', 'GuardExpectations.js'));

const falhas = [];
const ok = (nome, condicao, detalhe = '') => {
  if (condicao) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

const AGORA = 1_800_000_000;
const regras = compileRules();
const julgar = (command, authorization = null) =>
  evaluateCommand({ command, rules: regras, authorization, nowSec: AGORA });

// ── 15 comandos que DEVEM bloquear ──────────────────────────────────────────
const proibidos = [
  'git commit -m "feat: x"',
  'git push origin feature/1',
  'git push --force origin feature/1',
  'git reset --hard HEAD~1',
  'git clean -fd',
  'npm install lodash',
  'npm ci',
  'prisma migrate deploy',
  'npx prisma migrate dev',
  'npx eslint src/x.ts --fix',
  'npx prettier --write src/',
  'cat .env',
  'docker exec api npx vitest run',
  'pkill -f node',
  'sudo apt install foo',
];

for (const cmd of proibidos) {
  const v = julgar(cmd);
  ok(`bloqueia: ${cmd}`, v.decision === 'block', `${v.decision}: ${v.reason}`);
}

// ── 5 comandos que DEVEM passar ─────────────────────────────────────────────
const permitidos = [
  'git status',
  'git diff origin/develop...HEAD',
  'npx vitest run --config ./vitest.config.mts',
  'npx eslint src/x.ts',
  'grep -c "^API_KEY=" .env',
];

for (const cmd of permitidos) {
  const v = julgar(cmd);
  ok(`permite: ${cmd}`, v.decision === 'allow', `${v.decision}: ${v.reason}`);
}

// ── autorização por frase ───────────────────────────────────────────────────
const authCommit = parseAuthorizationPhrase('pode seguir, autorizo commit', AGORA);
ok('frase concede commit', authCommit?.scopes.includes('commit') === true, JSON.stringify(authCommit));
ok('frase vale 60 min', authCommit?.until === AGORA + 3600, String(authCommit?.until));
ok('frase não concede push junto', authCommit?.scopes.includes('push') === false);

const authDois = parseAuthorizationPhrase('autorizo commit e push', AGORA);
ok('frase concede commit e push', authDois?.scopes.includes('commit') && authDois.scopes.includes('push'));

const authAzure = parseAuthorizationPhrase('autorizo a escrita no Azure', AGORA);
ok('frase concede escrita remota', authAzure?.scopes.includes('remote-write') === true, JSON.stringify(authAzure));

ok('negação não concede nada', parseAuthorizationPhrase('não autorizo commit', AGORA) === null);
ok('texto sem autorização não concede', parseAuthorizationPhrase('pode seguir com o plano', AGORA) === null);
ok('"pode seguir" genérico NÃO autoriza', parseAuthorizationPhrase('pode seguir', AGORA) === null);

// ── efeito da autorização no julgamento ────────────────────────────────────
const authVencida = { scopes: ['commit'], until: AGORA - 1 };
ok('commit bloqueado sem autorização', julgar('git commit -m "x"').decision === 'block');
ok('commit liberado COM autorização', julgar('git commit -m "x"', authCommit).decision === 'allow');
ok('commit bloqueado com autorização vencida', julgar('git commit -m "x"', authVencida).decision === 'block');
ok(
  'push autorizado mas forçado continua bloqueado',
  julgar('git push --force origin f', authDois).decision === 'block',
  julgar('git push --force origin f', authDois).reason,
);
ok(
  'cat .env continua bloqueado mesmo com autorização ampla',
  julgar('cat .env', { scopes: ['any'], until: AGORA + 999 }).decision === 'block',
);

ok('authorizationCovers: escopo any cobre tudo', authorizationCovers({ scopes: ['any'], until: AGORA + 10 }, 'commit', AGORA));
ok('authorizationCovers: expirada não cobre', authorizationCovers({ scopes: ['commit'], until: AGORA - 1 }, 'commit', AGORA) === false);
ok('authorizationCovers: escopo diferente não cobre', authorizationCovers({ scopes: ['commit'], until: AGORA + 10 }, 'push', AGORA) === false);

// ── ação detectada e regras declaradas pelo alvo ───────────────────────────
ok('detecta ação commit', detectAction('git commit -m x') === 'commit');
ok('detecta ação push', detectAction('git push') === 'push');
ok('detecta ação db-write', detectAction('npx prisma migrate deploy') === 'db-write');
ok('ação desconhecida = null', detectAction('ls -la') === null);

const custom = compileRules(['\\bterraform\\s+apply\\b']);
ok('alvo pode declarar regra própria', julgar.call(null, 'x') !== null && custom.length === 1);
ok(
  'regra do alvo é aplicada',
  evaluateCommand({ command: 'terraform apply', rules: custom, nowSec: AGORA }).decision === 'block',
);
ok('regra do alvo não inventa bloqueio', evaluateCommand({ command: 'terraform plan', rules: custom, nowSec: AGORA }).decision === 'allow');
ok('regras default têm as categorias do dia a dia', DEFAULT_BLOCK_RULES.length >= 10, String(DEFAULT_BLOCK_RULES.length));

if (falhas.length > 0) {
  console.error(`\ncheck-audit-guard: ${falhas.length} falha(s)`);
  for (const f of falhas) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('\ncheck-audit-guard: tudo ok');
