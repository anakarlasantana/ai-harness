/**
 * entry.ts — sobe o serviço `agent-office-3d` COM o adapter `harness` extra (OFF-002 2A).
 *
 * O `dist-server/server.mjs` do vendor não expõe `startServer({ adapters })` pela
 * CLI; este bundle importa o `startServer` do vendor e passa o adapter `harness`
 * (que aceita `agent_name`/`agent_role`). É o mesmo serviço (mesma porta/token/UI),
 * só com um provider a mais em `GET /api/health.providers`.
 *
 * Bundled por `scripts/office-harness-server.mjs` para `dist/office-harness-server.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../../vendor/agent-office-3d/server/app.ts';
import { ensureConfig, effectivePort } from '../../vendor/agent-office-3d/scripts/lib/paths.mjs';
import { harnessAdapter } from './adapter.mjs';

// O bundle mora em `vendor/agent-office-3d/dist-server/harness-server.mjs`
// (assim `ws` resolve do node_modules do vendor). staticDir = `../dist` do vendor.
const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../vendor/agent-office-3d/dist-server
const staticDir = path.resolve(HERE, '..', 'dist');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
if (flag('-h') || flag('--help')) {
  console.log('office-harness-server — agent-office-3d + adapter harness (OFF-002)');
  console.log('Uso: node vendor/agent-office-3d/dist-server/harness-server.mjs [--quiet] [--port <n>]');
  process.exit(0);
}
const idxPort = args.indexOf('--port');
const cliPort = idxPort >= 0 ? Number(args[idxPort + 1]) : undefined;

const cfg = ensureConfig();
const port = cliPort && cliPort > 0 ? cliPort : effectivePort(cfg);
const host = cfg.host ?? '127.0.0.1';
const quiet = flag('--quiet');

const running = await startServer({
  port,
  host,
  token: cfg.token,
  staticDir: fs.existsSync(path.join(staticDir, 'index.html')) ? staticDir : undefined,
  quiet,
  adapters: [harnessAdapter],
});

if (!quiet) console.log(`office-harness-server em http://${host}:${running.port} (providers: harness+claude-code)`);

const shutdown = () => {
  running.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 250).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
