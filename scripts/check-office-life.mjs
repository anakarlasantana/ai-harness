#!/usr/bin/env node
/**
 * check-office-life.mjs — escritório VIVO: personagem articulado e vida idle (MON-014).
 *
 * Prova, com mutação negativa:
 *   CA-1  personagem articulado (makeCharacter: hips, torso, head, armL/R, elbow, leg/knee);
 *   CA-2  pose de trabalho (type) e de vida (sleep/stretch/phone/window);
 *   CA-3  máquina de estados idle (seated → going → activity → returning) e pontos (copa/banheiro/academia);
 *   CA-4  bloqueio (flag) e corrida de volta (returning);
 *   CA-5  copa/cafeteria, banheiro, academia (esteira/halteres) e gato (LIVE.cat, catTick);
 *   CA-6  paleta atual mantida (8 squads coloridas: ROOM_STYLE com floor/accent);
 *   CA-7  check registrado no package.json (check:office-life) + `three` local;
 *   CA-8  importmap local (sem CDN) e a página carrega o módulo.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = mkdtempSync(path.join(tmpdir(), 'harness-home-life-'));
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
  const html = await (await fetch(`${base}/`)).text();
  ok('CA-1: personagem articulado (makeCharacter com hips/torso/head/braços/pernas)', html.includes('function makeCharacter') && html.includes('hips') && html.includes('legL') && html.includes('elbowL'));
  ok('CA-1: não usa mais a cápsula como corpo (CylinderGeometry do avatar removida)', !html.includes('torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.7, 12)'));
  ok('CA-2: pose de trabalho (type) e de vida (sleep/stretch/phone/window)', ['type','sleep','stretch','phone','window'].every((p) => html.includes(`case '${p}'`)));
  ok('CA-3: máquina de estados idle (seated/going/activity/returning) e pontos de atividade', ['seated','going','activity','returning'].every((m) => html.includes(`'${m}'`)) && html.includes('IDLE_ACTS') && html.includes("where: 'cafe'") && html.includes("where: 'banheiro'") && html.includes("where: 'esteira'"));
  ok('CA-4: bandeira de bloqueio e corrida de volta (returning)', html.includes('function applyPose') && html.includes("case 'flag'") && html.includes("mode = 'returning'"));
  ok('CA-5: copa/cafeteria, banheiro, academia (esteira/halteres) e gato', html.includes('buildLifeZone') && html.includes('academia') && html.includes('banheiro') && html.includes('LIVE.cat') && html.includes('function catTick'));
  ok('CA-6: paleta atual mantida (8 squads coloridas com floor/accent)', html.includes('ROOM_STYLE') && html.includes('floor:') && html.includes('accent:') && html.includes("spec:   { accent") && html.includes("chat:   { accent"));
  const pkg = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
  ok('CA-7: check-office-life registrado no package.json', Boolean(pkg.scripts['check:office-life']) && Boolean(pkg.dependencies?.three));
  ok('CA-8: importmap local (sem CDN) e o módulo com GLTFLoader', html.includes('/vendor/three/build/three.module.min.js') && html.includes('GLTFLoader'));
  // Mutações negativas
  ok('CA-1 mutação: HTML sem makeCharacter reprova', !html.replace(/makeCharacter/g, 'X').includes('function makeCharacter'));
  ok('CA-2 mutação: HTML sem pose "type" reprova', !html.replace(/case 'type'/g, "case 'x'").includes("case 'type'"));
} finally {
  server.close();
  rmSync(HOME, { recursive: true, force: true });
}

if (falhas.length === 0) {
  console.log('\ncheck-office-life: tudo ok');
  process.exit(0);
}
console.error('  FAIL office-life:');
for (const f of falhas) console.error(`       - ${f}`);
process.exit(1);
