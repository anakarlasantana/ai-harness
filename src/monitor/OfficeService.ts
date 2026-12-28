import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { officeConfigPath, officeHealthy, officeUrl, markOfficeHarnessAdapter, DEFAULT_OFFICE_PORT } from './OfficeBridge.js';

/**
 * OfficeService — sobe/mantém o serviço local do `agent-office-3d`.
 *
 * O office vive em `vendor/agent-office-3d/` (clone do repo, ignorado no git).
 * O bundle do SERVIDOR fica em `dist-server/server.mjs` (o `build:server` do
 * próprio repo) e o script de boot é `scripts/start.mjs` (que faz build do app
 * se faltar). Aqui a preferência é NUNCA bloquear o harness:
 *   1. se a porta já responde `/api/health` → nada a fazer;
 *   2. senão spawna o servidor em background (detached, unref) e volta.
 *
 * A UI (React/Vite) só existe depois de `npm run build:app` no vendor; sem ela
 * o serviço sobe igual (API/WS funcionam), só a página fica vazia.
 */

/** Raiz do vendor (a partir do `dist/` do harness): `<repo>/vendor/agent-office-3d`. */
export function officeVendorDir(): string {
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'vendor', 'agent-office-3d');
}

/** O clone do agent-office-3d existe em `vendor/`? */
export function officeVendored(): boolean {
  return fs.existsSync(path.join(officeVendorDir(), 'package.json'));
}

/** Caminho do bundle do servidor (o que realmente roda). */
export function officeServerBundle(): string {
  // OFF-002 2A: prefere o `harness-server.mjs` (mesmo servidor + adapter `harness`);
  // cai no `server.mjs` do vendor se o bundle do harness ainda não foi gerado.
  const harness = path.join(officeVendorDir(), 'dist-server', 'harness-server.mjs');
  return fs.existsSync(harness) ? harness : path.join(officeVendorDir(), 'dist-server', 'server.mjs');
}

export interface EnsureOfficeOptions {
  /** porta (default: a do config, 4317) */
  port?: number;
}

export interface EnsureOfficeResult {
  /** o serviço está respondendo `/api/health` agora? */
  running: boolean;
  /** subimos um processo novo nesta chamada? */
  started: boolean;
  /** URL base (ex.: http://127.0.0.1:4317) */
  url: string;
  /** motivo quando não foi possível subir (para o log) */
  reason?: string;
}

/**
 * Garante o serviço do office no ar. Fire-and-forget no spawn: quando sobe um
 * processo novo, `running` volta true logo em seguida (a checagem real é do
 * `/api/health`; o dashboard redireciona só quando ele responder).
 */
export async function ensureOfficeService(opts: EnsureOfficeOptions = {}): Promise<EnsureOfficeResult> {
  const cfg = officeConfigPath();
  const url = officeUrl();
  if (await officeHealthy()) return { running: true, started: false, url };

  if (!officeVendored()) {
    return { running: false, started: false, url, reason: 'vendor/agent-office-3d ausente (rode `npm run office:setup`)' };
  }
  const bundle = officeServerBundle();
  if (!fs.existsSync(bundle)) {
    return {
      running: false,
      started: false,
      url,
      reason: 'dist-server/server.mjs ausente (rode `npm run office:setup` ou `npm --prefix vendor/agent-office-3d run build:server`)',
    };
  }
  if (!fs.existsSync(cfg)) {
    return {
      running: false,
      started: false,
      url,
      reason: `config ausente em ${cfg} (rode \`npm run office:setup\`)`,
    };
  }
  try {
    // OFF-002: sobe o harness-server (adapter `harness`) → marca no config para o
    // `ai ops hook` (processo curto) usar o segmento `harness` de forma síncrona.
    if (bundle.endsWith('harness-server.mjs')) markOfficeHarnessAdapter(true);
    const child = spawn(process.execPath, [bundle, '--quiet'], {
      cwd: officeVendorDir(),
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ...(opts.port ? { AGENT_OFFICE_PORT: String(opts.port) } : {}) },
    });
    child.unref();
    return { running: true, started: true, url };
  } catch (err) {
    return {
      running: false,
      started: false,
      url,
      reason: `falha ao subir o office: ${(err as Error).message}`,
    };
  }
}

/** Porta efetiva do office (config/env), para mensagens de log. */
export function officePort(): number {
  const n = Number(process.env.AGENT_OFFICE_PORT ?? '');
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : DEFAULT_OFFICE_PORT;
}
