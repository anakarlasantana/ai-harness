#!/usr/bin/env node
/**
 * office-harness-server.mjs — gera `dist/office-harness-server.mjs` (OFF-002 Fase 2).
 *
 * Bundle esbuild (do vendor) de `scripts/office-harness/entry.ts`: é o mesmo
 * `startServer` do `agent-office-3d`, com o adapter `harness` extra
 * (`provider=harness`). Assim o office aceita `agent_name`/`agent_role` sem
 * editar arquivo do vendor (re-clone não perde nada).
 *
 * Uso: node scripts/office-harness-server.mjs   (idempotente; rápido)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(RAIZ, 'vendor', 'agent-office-3d');
const ENTRY = path.join(RAIZ, 'scripts', 'office-harness', 'entry.ts');
const OUT = path.join(VENDOR, 'dist-server', 'harness-server.mjs');

if (!fs.existsSync(path.join(VENDOR, 'server', 'app.ts'))) {
  console.error('vendor/agent-office-3d ausente (rode `npm run office:setup`) — bundle não gerado.');
  process.exit(0); // não é fatal: o office sobe pelo server.mjs padrão
}

const esbuildPath = path.join(VENDOR, 'node_modules', 'esbuild', 'lib', 'main.js');
const esbuild = await import(pathToFileURL(esbuildPath).href);

await esbuild.build({
  absWorkingDir: RAIZ,
  entryPoints: [ENTRY],
  outfile: OUT,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  banner: { js: '// AI Harness — agent-office-3d + adapter harness (OFF-002). Gerado por scripts/office-harness-server.mjs — nao editar.' },
});

console.log(`office-harness-server: ${path.relative(RAIZ, OUT)} (${fs.statSync(OUT).size} bytes)`);
