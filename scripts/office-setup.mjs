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
 *   2b. verifica integridade dos pacotes (um install interrompido/erro de disco
 *      deixa o binding nativo do Rolldown ou o hls.mjs truncado) e reinstala;
 *   3. `npm run build:server` (bundle do serviço em `dist-server/server.mjs`);
 *   4. cria `~/.agent-office-3d/config.json` (porta + token) se faltar;
 *   5. constrói a UI (`npm run build:app`); se o ambiente não conseguir, avisa
 *      e segue — a API/WS e a ponte sobem igual.
 *
 * 0 crédito. Idempotente: rodar de novo não refaz o que já existe.
 */
import fs from 'node:fs';
import os from 'node:os';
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

// 2b. integridade: um `npm install` interrompido/erro de disco deixa pacote
// TRUNCADO (ex.: o binário nativo do Rolldown e o hls.mjs ficaram sem os
// arquivos do `exports`). Detecta entrypoint ausente e reinstala o pacote.
function brokenPackages(root) {
  const bad = [];
  const nm = path.join(root, 'node_modules');
  let entries;
  try {
    entries = fs.readdirSync(nm);
  } catch {
    return bad;
  }
  const visit = (dir) => {
    let pj;
    try {
      pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      return;
    }
    // Pacote só de tipos (@types/*) não tem runtime; não é truncado por falta de .js.
    if (typeof pj.name === 'string' && pj.name.startsWith('@types/')) return;
    const check = (rel) => {
      if (typeof rel !== 'string' || !rel.startsWith('./')) return;
      // `exports` de tipos aponta para .d.ts (não é entrypoint de runtime).
      if (rel.endsWith('.d.ts')) return;
      const abs = path.join(dir, rel);
      // sem extensão: o Node tenta .js/.json/.node
      const ok = fs.existsSync(abs) || ['.js', '.json', '.node', '.mjs'].some((e) => fs.existsSync(abs + e));
      if (!ok) bad.push({ dir, pkg: pj.name, missing: rel });
    };
    check(pj.main);
    check(pj.module);
    const exp = pj.exports;
    if (exp && typeof exp === 'object') {
      for (const v of [exp['.'], exp]) {
        if (typeof v === 'string') check(v);
        else if (v && typeof v === 'object') for (const k of ['import', 'require', 'default']) check(v[k]);
      }
    }
  };
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const full = path.join(nm, name);
    if (name.startsWith('@')) {
      try {
        for (const sub of fs.readdirSync(full)) visit(path.join(full, sub));
      } catch {
        // escopo vazio
      }
    } else visit(full);
  }
  return bad;
}

{
  const bad = brokenPackages(VENDOR);
  if (bad.length > 0) {
    const pkgs = [...new Set(bad.map((b) => b.pkg))];
    log(`integridade: ${pkgs.length} pacote(s) truncado(s) (${pkgs.slice(0, 3).join(', ')}) — reinstalando...`);
    for (const p of pkgs) {
      try {
        fs.rmSync(path.join(VENDOR, 'node_modules', p), { recursive: true, force: true });
      } catch {
        // segue; o npm install repara o que puder
      }
    }
    const r = run('npm', ['install', '--force', '--no-audit', '--no-fund'], { cwd: VENDOR });
    if (r.status !== 0) fail('reinstalação dos pacotes truncados falhou');
    const after = brokenPackages(VENDOR);
    if (after.length > 0) log(`ainda incompleto(s): ${[...new Set(after.map((b) => b.pkg))].join(', ')} (pode indicar erro de disco)`);
  } else {
    log('integridade: pacotes do vendor ok');
  }
}

// 3. build do servidor (esbuild — confiável neste ambiente)
if (!has(path.join(VENDOR, 'dist-server', 'server.mjs'))) {
  log('gerando o bundle do serviço (build:server)...');
  const r = run('npm', ['run', 'build:server'], { cwd: VENDOR });
  if (r.status !== 0) fail('build:server falhou');
} else {
  log('dist-server/server.mjs já existe');
}

// 3b. OFF-002: bundle do harness-server (mesmo serviço + adapter `harness`)
{
  const r = run(process.execPath, [path.join(RAIZ, 'scripts', 'office-harness-server.mjs')], { cwd: RAIZ });
  if (r.status !== 0) log('aviso: harness-server não gerado (o office sobe pelo server.mjs padrão)');
  else {
    log('dist-server/harness-server.mjs (adapter harness) ok');
    // Marca o config para o `ai ops hook` (processo curto) usar o segmento `harness`.
    try {
      const cfgFile = path.join(process.env.AGENT_OFFICE_HOME || path.join(os.homedir(), '.agent-office-3d'), 'config.json');
      const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
      cfg.harness = true;
      fs.writeFileSync(cfgFile, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
    } catch {
      // config ainda não existe (o passo 4 cria); o OfficeService marca ao subir
    }
  }
}

// 4. config local (porta + token) via o módulo oficial de paths do vendor
try {
  const paths = await import(path.join(VENDOR, 'scripts', 'lib', 'paths.mjs'));
  const cfg = paths.ensureConfig();
  log(`config: ${paths.configPath()} (porta ${cfg.port})`);
} catch (err) {
  fail(`não consegui criar a config do office: ${err instanceof Error ? err.message : String(err)}`);
}

// 5. UI: o `dist/index.html` gerado pelo Vite referencia `assets/`; um html sem
// `assets/` é placeholder (UI ausente) e precisa ser (re)construído.
function uiBuilt(root) {
  const index = path.join(root, 'dist', 'index.html');
  if (!fs.existsSync(index)) return false;
  try {
    const html = fs.readFileSync(index, 'utf8');
    return /\/assets\/|\bassets\//.test(html);
  } catch {
    return false;
  }
}
if (!uiBuilt(VENDOR)) {
  log('construindo a UI (build:app)...');
  const r = run('npm', ['run', 'build:app'], { cwd: VENDOR });
  if (r.status !== 0) {
    log('build:app não rodou aqui — o serviço e a API/WS sobem mesmo assim; a página fica sem a UI.');
    log('dica: se falhar com "Bus error", o pacote @rolldown/binding-* está truncado (rode este setup de novo).');
  }
} else {
  log('UI do office já construída (dist/)');
}

console.log('\n  Pronto. Rode: npm run office:start   (ou `ai ops dashboard`, que sobe os dois juntos)');
