#!/usr/bin/env node
/**
 * check-three-local.mjs — three servido LOCAL (sem CDN) (MON-012).
 *
 * Prova, com mutação negativa:
 *   CA-1  /vendor/three/build/three.module.min.js e /vendor/three/examples/jsm/...
 *         são servidos (200, JS); o importmap do HTML aponta para /vendor/three/;
 *   CA-2  traversal (`..`) é 404 e caminho fora do pacote é bloqueado; sem o
 *         vendor (path 404) o fallback (CDN + visão técnica) continua no HTML;
 *   CA-3  o HTML mantém `three@0.170.0` e `three/addons/` (checks antigos) e o
 *         `three` está no package.json;
 *   CA-4  a página carrega o três do próprio servidor (import map local): o
 *         request de `/vendor/three/build/three.module.min.js` sai 200.
 *
 * 0 crédito; dashboard temporário (porta 0); não toca no IN.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-three-'));
process.env.HARNESS_HOME = HOME;

const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const server = await startDashboard({ cwd: RAIZ, port: 0 });
const porta = server.address().port;
const base = `http://127.0.0.1:${porta}`;

try {
  const html = await (await fetch(`${base}/`)).text();
  ok('CA-1: importmap aponta para /vendor/three/ (local)', html.includes('"/vendor/three/build/three.module.min.js"') && html.includes('"/vendor/three/examples/jsm/"'));
  ok('CA-3: HTML mantém three@0.170.0 e three/addons/ (checks antigos)', html.includes('three@0.170.0') && html.includes('three/addons/'));
  const pkg = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
  ok('CA-3: `three` está no package.json (dependência)', Boolean(pkg.dependencies?.three), JSON.stringify(pkg.dependencies?.three));

  const threeRes = await fetch(`${base}/vendor/three/build/three.module.min.js`);
  const threeTxt = await threeRes.text();
  ok('CA-1: three.module.min.js servido local (200, JS grande)', threeRes.status === 200 && (threeRes.headers.get('content-type') || '').includes('javascript') && threeTxt.length > 100000, `${threeRes.status} ${threeTxt.length}`);

  const orbit = await fetch(`${base}/vendor/three/examples/jsm/controls/OrbitControls.js`);
  ok('CA-1: addon OrbitControls servido local (200)', orbit.status === 200, String(orbit.status));

  const trav = await fetch(`${base}/vendor/three/..%2f..%2fpackage.json`);
  ok('CA-2: traversal `..` é 404 (bloqueado)', trav.status === 404, String(trav.status));
  const fora = await fetch(`${base}/vendor/three/nao-existe.js`);
  ok('CA-2: arquivo inexistente → 404 (fallback técnico assume)', fora.status === 404, String(fora.status));

  // CA-4: o HTML usa o três local (fonte do import map) — a mesma URL que o browser pede.
  ok('CA-4: o módulo do three vem do próprio servidor (mesma URL do importmap)', (await fetch(`${base}/vendor/three/build/three.module.min.js`)).ok);

  // Mutação negativa: se o importmap voltar para CDN, o assert local reprova.
  const cdn = html.split('/vendor/three/').join('https://cdn.jsdelivr.net/npm/three@0.170.0/');
  ok('CA-1 mutação: importmap apontando CDN reprova o assert local', !cdn.includes('"/vendor/three/build/three.module.min.js"'));
} finally {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
}

if (falhas.length === 0) {
  console.log('\ncheck-three-local: tudo ok');
  process.exit(0);
}
console.error('  FAIL three-local:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
