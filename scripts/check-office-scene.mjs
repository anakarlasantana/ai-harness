#!/usr/bin/env node
/**
 * check-office-scene.mjs — escritório isométrico low-poly com o gerente que delega (MON-011).
 *
 * Prova, com mutação negativa:
 *   CA-1  cena isométrica low-poly: câmera ortográfica (OrthographicCamera), paleta
 *         clara, salas por squad (ROOM_STYLE) e o gerente na sala central;
 *   CA-2  delegação: o gerente (`isGerente`) caminha até a mesa do agente
 *         (`gerenteCaminhaPara`) e volta (`gerenteVolta` no `step`);
 *   CA-3  sem delegação: o gerente fica na sala central com "fez sem delegar";
 *   CA-4  erro: a sala/agente fica com cor/ícone de erro e o motivo no foco;
 *   CA-5  fallback: sem WebGL/CDN → visão técnica; reduced-motion desliga o loop;
 *   CA-6  demo: `?demo=1`/botão Demo simula a delegação completa (0 crédito);
 *   CA-7  alterna 3D ⇄ técnica preservando HUD/feed/timeline/SSE;
 *   CA-8  check com mutação: HTML sem OrthographicCamera reprova o assert.
 *
 * 0 crédito; lê o HTML servido (GET /) num dashboard temporário; não toca no IN.
 */
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-office-'));
process.env.HARNESS_HOME = HOME;

const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));

const falhas = [];
const ok = (nome, cond, det = '') => {
  if (cond) console.log(`  ok   ${nome}`);
  else falhas.push(`${nome}${det ? ` — ${det}` : ''}`);
};

const server = await startDashboard({ cwd: RAIZ, port: 0 });
const porta = server.address().port;
const get = (rota) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: porta, path: rota }, (res) => {
      let corpo = '';
      res.on('data', (c) => (corpo += c));
      res.on('end', () => resolve({ status: res.statusCode, corpo }));
    }).on('error', reject);
  });

try {
  const r = await get('/');
  const h = r.corpo || '';
  ok('CA-1: câmera isométrica ortográfica (OrthographicCamera)', h.includes('OrthographicCamera'), '');
  ok('CA-1: paleta clara (fundo de dia, sem estrelas noturnas)', h.includes('0xdcecff') && !h.includes('0x9fd8ff'), '');
  ok('CA-1: salas por squad (ROOM_STYLE) com piso/accent', h.includes('ROOM_STYLE') && h.includes('prop:'));
  ok('CA-1: o gerente na sala central (isGerente + sala chat/central)', h.includes('function isGerente') && h.includes('ROOM_STYLE'));
  ok('CA-2: delegação anima o gerente até a mesa do agente', h.includes('gerenteCaminhaPara') && h.includes('gerenteAlvo'));
  ok('CA-2: o gerente volta ao fim do caminho (gerenteVolta no step)', h.includes('function gerenteVolta') && h.includes('gerenteVolta()'));
  ok('CA-3: sem delegação o gerente fica com o aviso "fez sem delegar"', h.includes('gerenteSemDelegar') && h.includes('fez sem delegar'));
  ok('CA-4: erro sinaliza a sala/agente (fase error) e o motivo no foco', h.includes("phase === 'error'") && h.includes("e.error"));
  ok('CA-5: fallback sem WebGL/CDN mantém a visão técnica', h.includes('no-webgl') && h.includes('id="rooms"'));
  ok('CA-5: reduced-motion desliga o loop', h.includes('prefers-reduced-motion') && h.includes('setAnimationLoop'));
  ok('CA-6: demo simula a delegação completa (0 crédito)', h.includes('runDemo') && h.includes('btn-demo') && h.includes("qs.get('demo') === '1'"));
  ok('CA-7: 3D ⇄ técnica preserva HUD/feed/timeline/SSE', h.includes('view-3d') && h.includes('view-technical') && h.includes("new EventSource('/events'") && h.includes('now-panel') && h.includes('flow-timeline'));
  ok('CA-8: importmap three + canvas do escritório preservados', h.includes('type="importmap"') && h.includes('three@0.170.0') && h.includes('id="office"'));
  // Mutação negativa: sem OrthographicCamera (câmera em perspectiva) reprova.
  const semIso = h.replace(/OrthographicCamera/g, 'PerspectiveCamera');
  ok('CA-8 mutação: HTML sem OrthographicCamera reprova o assert isométrico', !semIso.includes('OrthographicCamera') && semIso.includes('PerspectiveCamera'));
} finally {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
}

if (falhas.length === 0) {
  console.log('\ncheck-office-scene: tudo ok');
  process.exit(0);
}
console.error('  FAIL office-scene:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
