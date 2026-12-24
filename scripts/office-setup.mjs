#!/usr/bin/env node
/**
 * office-setup.mjs — prepara o `agent-office-3d` (escritório 3D) em `vendor/`.
 *
 * Faz o que o `npm run setup` do projeto faria, sem depender de interação e
 * sem instalar os hooks dele no Claude Code (os hooks do harness já alimentam
 * o office pela ponte `src/monitor/OfficeBridge.ts`):
 *
 *   1. clona `vitormenoli/agent-office-3d` em `vendor/agent-office-3d` se faltar;
 *   2. `npm install` das dependências do vendor;
 *   3. `npm run build:server` (bundle do serviço em `dist-server/server.mjs`);
 *   4. cria `~/.agent-office-3d/config.json` (porta + token) se faltar;
 *   5. tenta `npm run build:app` (UI); se o ambiente não conseguir (ex.: o
 *      Rolldown/Vite morre com Bus error), avisa e segue — a API/WS sobe igual.
 *
 * 0 crédito. Idempotente: rodar de novo não refaz o que já existe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(RAIZ, 'vendor', 'agent-office-3d');
const REPO = 'https://github.com/vitormenoli/agent-office-3d.git';

const log = (m) => console.log(`  ${m}`);
const fail = (m) => {
  console.error(`  erro: ${m}`);
  process.exitCode = 1;
};

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { stdio: 'inherit', cwd: opts.cwd ?? RAIZ, env: process.env, shell: false });
}

function has(p) {
  return fs.existsSync(p);
}

// 1. clone
if (!has(path.join(VENDOR, 'package.json'))) {
  if (!has(path.join(RAIZ, 'vendor'))) fs.mkdirSync(path.join(RAIZ, 'vendor'), { recursive: true });
  log(`clonando ${REPO} em vendor/agent-office-3d ...`);
  const r = run('git', ['clone', '--depth', '1', REPO, VENDOR]);
  if (r.status !== 0) {
    fail('clone falhou');
    process.exit(1);
  }
} else {
  log('vendor/agent-office-3d já existe (clone ok)');
}

// 2. npm install
if (!has(path.join(VENDOR, 'node_modules', 'ws', 'package.json'))) {
  log('npm install no vendor (pode demorar)...');
  const r = run('npm', ['install', '--no-audit', '--no-fund'], { cwd: VENDOR });
  if (r.status !== 0) fail('npm install do vendor falhou');
} else {
  log('dependências do vendor já instaladas');
}

// 3. build do servidor (esbuild — confiável neste ambiente)
if (!has(path.join(VENDOR, 'dist-server', 'server.mjs'))) {
  log('gerando o bundle do serviço (build:server)...');
  const r = run('npm', ['run', 'build:server'], { cwd: VENDOR });
  if (r.status !== 0) fail('build:server falhou');
} else {
  log('dist-server/server.mjs já existe');
}

// 4. config local (porta + token) via o módulo oficial de paths do vendor
try {
  const paths = await import(path.join(VENDOR, 'scripts', 'lib', 'paths.mjs'));
  const cfg = paths.ensureConfig();
  log(`config: ${paths.configPath()} (porta ${cfg.port})`);
} catch (err) {
  fail(`não consegui criar a config do office: ${err instanceof Error ? err.message : String(err)}`);
}

// 5. UI (best-effort): Vite/Rolldown pode não rodar em todo ambiente
if (!has(path.join(VENDOR, 'dist', 'index.html')) || !fs.existsSync(path.join(VENDOR, 'dist', 'assets'))) {
  log('tentando construir a UI (build:app)... (pode falhar em ambientes sem suporte a Rolldown)');
  const r = run('npm', ['run', 'build:app'], { cwd: VENDOR });
  if (r.status !== 0) {
    log('build:app não rodou aqui — o serviço e a API/WS sobem mesmo assim; a página fica sem a UI.');
  }
} else {
  log('UI do office já construída (dist/)');
}

console.log('\n  Pronto. Rode: npm run office:start   (ou `ai ops dashboard`, que sobe os dois juntos)');
