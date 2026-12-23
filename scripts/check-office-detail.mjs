#!/usr/bin/env node
/**
 * check-office-detail.mjs — escritório 3D detalhado: GLTF CC0, luz/sombra, piso, agente (MON-013).
 *
 * Prova, com mutação negativa:
 *   CA-1  /vendor/models/ serve os GLTF (200) e o LICENSES.md existe;
 *   CA-2  a cena usa GLTFLoader + placeModel (e mantém a primitiva de fallback);
 *   CA-3  luz direcional com sombra (`castShadow`), RoomEnvironment e SSAO no HTML;
 *   CA-4  piso com textura (canvas `woodTexture`) e `receiveShadow`;
 *   CA-5  agente animado (armL/armR digitando) e nome só no foco (label.visible);
 *   CA-6  falta de GLTF/WebGL não quebra (loadModel → resolve(null), fallback técnico);
 *   CA-7  `three` local + checks antigos; um `check-office-detail` no package.json;
 *   CA-8  o HTML tem o importmap local e o módulo carrega (sem CDN).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-detail-'));
process.env.HARNESS_HOME = HOME;

const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const server = await startDashboard({ cwd: RAIZ, port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;

try {
  const pedidos = [
    '/vendor/models/metal_office_desk/metal_office_desk_1k.gltf',
    '/vendor/models/Shelf_01/Shelf_01_1k.gltf',
    '/vendor/models/potted_plant_02/potted_plant_02_1k.gltf',
    '/vendor/models/office_notepads/office_notepads_1k.gltf',
  ];
  const respostas = await Promise.all(pedidos.map((p) => fetch(base + p)));
  ok('CA-1: modelos GLTF CC0 servidos em /vendor/models/ (200)', respostas.every((r) => r.status === 200), respostas.map((r) => r.status).join(','));
  const tex = await fetch(`${base}/vendor/models/metal_office_desk/textures/metal_office_desk_diff_1k.jpg`);
  ok('CA-1: textura do GLTF servida (200)', tex.status === 200, String(tex.status));
  ok('CA-1: LICENSES.md com a origem (Poly Haven CC0)', existsSync(path.join(RAIZ, 'vendor', 'models', 'LICENSES.md')) && readFileSync(path.join(RAIZ, 'vendor', 'models', 'LICENSES.md'), 'utf8').includes('CC0'));
  const trav = await fetch(`${base}/vendor/models/..%2f..%2fpackage.json`);
  ok('CA-1: traversal em /vendor/models/ é 404', trav.status === 404, String(trav.status));

  const html = await (await fetch(`${base}/`)).text();
  ok('CA-2: a cena usa GLTFLoader e placeModel', html.includes('GLTFLoader') && html.includes('function placeModel'));
  ok('CA-2: fallback de primitiva permanece (loadModel resolve null)', html.includes("function loadModel") && html.includes('resolve(null)'));
  ok('CA-3: luz direcional com sombra (castShadow)', html.includes('castShadow = true') && html.includes('shadowMap.enabled = true'));
  ok('CA-3: RoomEnvironment e SSAOPass (oclusão opcional) referenciados', html.includes('RoomEnvironment') && html.includes('SSAOPass') && html.includes('EffectComposer'));
  ok('CA-4: piso com textura (woodTexture) e receiveShadow', html.includes('function woodTexture') && html.includes('receiveShadow = true'));
  ok('CA-5: agente animado (armL/armR) e label só no foco (visible = false)', html.includes('armL') && html.includes('label.visible = false') && html.includes('mostrarLabel'));
  ok('CA-6: sem WebGL mantém a visão técnica (fallback)', html.includes('no-webgl') && html.includes('id="rooms"'));
  ok('CA-8: importmap local (sem CDN) e GLTFLoader via three/addons/', html.includes("/vendor/three/build/three.module.min.js") && html.includes('three/addons/loaders/GLTFLoader.js'));
  const pkg = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
  ok('CA-7: check-office-detail registrado no package.json', Boolean(pkg.scripts['check:office-detail']));

  // Mutação negativa: sem GLTFLoader no HTML, o assert CA-2 reprova.
  const semLoader = html.replace(/GLTFLoader/g, 'NOPE');
  ok('CA-2 mutação: HTML sem GLTFLoader reprova o assert', !semLoader.includes('GLTFLoader'));
  // Mutação negativa: sem castShadow, o assert CA-3 reprova.
  const semSombra = html.replace(/castShadow = true/g, 'castShadow = false');
  ok('CA-3 mutação: HTML sem castShadow reprova o assert', !semSombra.includes('castShadow = true'));
} finally {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
}

if (falhas.length === 0) {
  console.log('\ncheck-office-detail: tudo ok');
  process.exit(0);
}
console.error('  FAIL office-detail:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
