#!/usr/bin/env node
/**
 * run-check-isolated.mjs — roda a cadeia do `npm run check` com um HARNESS_HOME
 * temporário (MON-007 RN-3 / CA-6).
 *
 * POR QUE existe: o monitor é CENTRAL (`~/.harness/logs/events.jsonl`). Um check
 * que emite evento sem isolar o HARNESS_HOME suja o monitor real do usuário. Foi
 * o que aconteceu: `check-autonomy` gravava um `flow@AUD-Y` a cada commit. Em vez
 * de lembrar de isolar check por check, o runner isola todos de uma vez e depois
 * PROVA que o log central não recebeu nada gerado pelo check.
 *
 * Uso: node scripts/run-check-isolated.mjs <script-npm>   (ex.: check:all)
 *      node scripts/run-check-isolated.mjs --node <arquivo.mjs>   (usado pela mutação negativa)
 * Exit: o do script; 1 se o log central recebeu evento do check.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const alvo = process.argv[2] || 'check:all';

// O log central REAL: o do usuário, antes de redirecionar o HARNESS_HOME.
const homeReal = process.env.HARNESS_HOME?.trim()
  ? path.resolve(process.env.HARNESS_HOME)
  : path.join(homedir(), '.harness');
const centralReal = path.join(homeReal, 'logs', 'events.jsonl');

const linhasDe = (arquivo) =>
  existsSync(arquivo) ? readFileSync(arquivo, 'utf8').split('\n').filter((l) => l.trim()) : [];

const antes = linhasDe(centralReal).length;
const inicio = new Date().toISOString();
const homeIsolado = mkdtempSync(path.join(tmpdir(), 'harness-check-home-'));

const [cmd, args] = alvo === '--node' ? [process.execPath, [process.argv[3]]] : ['npm', ['run', '--silent', alvo]];
const r = spawnSync(cmd, args, {
  stdio: 'inherit',
  env: {
    ...process.env,
    HARNESS_HOME: homeIsolado,
    // Todo evento emitido durante o check é teste, nunca trabalho real.
    HARNESS_EVENT_SOURCE: 'test',
    HARNESS_HOOK_NO_DASHBOARD: '1',
    // OFF-001: os checks não podem criar "moradores" no agent-office-3d real
    // (era o que deixava 18 agentes de workspaces temporários no escritório).
    HARNESS_OFFICE_DISABLED: '1',
  },
});

rmSync(homeIsolado, { recursive: true, force: true });

// Prova: linhas novas no log central só podem ser trabalho real concorrente
// (uma sessão de chat aberta enquanto o check roda). Evento de teste, simulação
// ou de workspace temporário = vazamento.
const novas = linhasDe(centralReal).slice(antes);
const vazadas = novas.filter((linha) => {
  try {
    const e = JSON.parse(linha);
    if (typeof e.at === 'string' && e.at < inicio) return false;
    const cwd = String(e.cwd ?? '');
    return e.source === 'test' || e.source === 'simulated' || e.model === 'fake-model' || cwd.startsWith(tmpdir());
  } catch {
    return false;
  }
});

if (vazadas.length > 0) {
  console.error(`\n✗ o check gravou ${vazadas.length} evento(s) no monitor real (${centralReal}):`);
  for (const l of vazadas.slice(0, 5)) console.error(`  ${l.slice(0, 160)}`);
  console.error('  Isole o HARNESS_HOME no check que emitiu (ver scripts/run-check-isolated.mjs).');
  process.exit(1);
}

if (r.status === 0) console.log(`monitor-isolation: tudo ok (log central: ${antes} → ${antes + novas.length} linhas, 0 do check)`);
process.exit(r.status ?? 1);
