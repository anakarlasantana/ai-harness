#!/usr/bin/env node
/**
 * run-all.mjs — sobe o `agent-office-3d` (escritório 3D) e o dashboard do
 * harness juntos, com uma única tela: `ai ops dashboard` (3000) redireciona a
 * home para o office (4317); a API/SSE continua em 3000.
 *
 *   node scripts/run-all.mjs [--port 3000] [--no-office]
 *
 * Ctrl+C encerra os dois (o dashboard e o processo do office que este script
 * subiu). 0 crédito; sem LLM.
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(RAIZ, 'dist', 'index.js');
const VENDOR = path.join(RAIZ, 'vendor', 'agent-office-3d');
const BUNDLE = path.join(VENDOR, 'dist-server', 'server.mjs');

const argv = process.argv.slice(2);
const noOffice = argv.includes('--no-office');
const portIdx = argv.indexOf('--port');
const port = portIdx >= 0 ? argv[portIdx + 1] : '';

const children = [];
function start(cmd, args, cwd, env = {}) {
  const child = spawn(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  children.push(child);
  return child;
}
function shutdown() {
  for (const c of children) {
    try {
      if (!c.killed) c.kill('SIGTERM');
    } catch {
      // já morto
    }
  }
  setTimeout(() => process.exit(0), 300).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (!noOffice) {
  try {
    const health = await fetch('http://127.0.0.1:4317/api/health', { signal: AbortSignal.timeout(500) });
    if (!health.ok) throw new Error('down');
    console.log('  agent-office-3d já está no ar em http://127.0.0.1:4317');
  } catch {
    if (await import('node:fs').then((fs) => fs.existsSync(BUNDLE))) {
      console.log('  subindo agent-office-3d ...');
      start(process.execPath, [BUNDLE, '--quiet'], VENDOR);
    } else {
      console.warn('  agent-office-3d não está preparado (rode `npm run office:setup`) — seguindo só com o dashboard.');
    }
  }
}

const dashArgs = [CLI, 'ops', 'dashboard', ...(port ? ['--port', port] : []), ...(noOffice ? ['--no-office'] : [])];
start(process.execPath, dashArgs, RAIZ);
