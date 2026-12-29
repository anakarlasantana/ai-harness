#!/usr/bin/env node
/**
 * check-exec-safe.mjs — U3 (PHASE-00) T-GAP-03: caracteriza o CommandRunner.
 *
 * Positivos: comando da whitelist roda; timeoutMs mata com SIGKILL; `clipped`
 * corta em 50/100 linhas. Negativos: raiz fora da whitelist lança; `;` não
 * encadeia (sem shell). `@legacy`: ambiente completo herdado (FAKE_SECRET vaza
 * ao filho); `node -e` e `docker` aceitos.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { execSafe } = await import(path.join(RAIZ, 'dist', 'engine', 'CommandRunner.js'));

const c = checker('check-exec-safe');

// ── positivos ────────────────────────────────────────────────────────────────
{
  const r = await execSafe('node -e "console.log(\'oi\')"', process.cwd());
  c.ok('comando da whitelist roda (ok)', r.ok === true && r.stdout.includes('oi'), `ok=${r.ok} code=${r.code}`);
}

{
  // tempo esgotado: `node -e "setTimeout(...)"` demora mais que o teto → SIGKILL
  const t0 = Date.now();
  const r = await execSafe('node -e "setTimeout(()=>{}, 3000)"', process.cwd(), { timeoutMs: 300 });
  const durou = Date.now() - t0;
  c.ok('timeoutMs mata (SIGKILL) antes do teto', r.timedOut === true && durou < 2500, `timedOut=${r.timedOut} durou=${durou}ms`);
}

{
  // clipped: `clipSmart` corta quando > head+tail (50+100=150). 200 linhas →
  // head 50 + marcador "omitted" + tail 100 (nunca repassa as 200).
  const r = await execSafe(`node -e "for(let i=0;i<200;i++) console.log('L'+i)"`, process.cwd());
  const linhas = r.clipped.split('\n');
  c.ok('clipped corta saída longa (200 > 150 → head+tail+marcador)', r.clipped.includes('lines omitted') && linhas.length < 200, `${linhas.length} linhas, cortou=${r.clipped.includes('lines omitted')}`);
}

// ── negativos ────────────────────────────────────────────────────────────────
{
  let lançou = false;
  try {
    await execSafe('curl http://exemplo', process.cwd());
  } catch (e) {
    lançou = true;
  }
  c.ok('raiz fora da whitelist lança', lançou);
}

{
  // sem shell: `;` é tratado como literal (token único), não encadeia
  let lançou = false;
  try {
    // `ls;` não é raiz permitida nem encadeia
    await execSafe('ls; rm -rf /tmp/x', process.cwd());
  } catch (e) {
    lançou = true;
  }
  // A tokenização sem shell trata "ls;" como root "ls;" → fora da whitelist
  c.ok('`;` não encadeia (sem shell: root com `;` não casa whitelist)', lançou);
}

// ── @legacy (comportamento errado fixado) ─────────────────────────────────────
{
  // O ambiente completo é herdado pelo filho: um FAKE_SECRET vaza.
  const r = await execSafe('node -e "console.log(process.env.FAKE_SECRET ?? \'ausente\')"', process.cwd(), {
    env: { FAKE_SECRET: 'sk-fake-vazou' },
  });
  c.legacy('AUD-019', 'execSafe: ambiente completo herdado (FAKE_SECRET aparece no filho)', r.stdout.includes('sk-fake-vazou'));
}

{
  // `node -e` é aceito (permite execução arbitrária de JS pelo modelo).
  const r = await execSafe('node -e "console.log(1+1)"', process.cwd());
  c.legacy('AUD-019', 'execSafe: `node -e` aceito (execução arbitrária)', r.ok === true && r.stdout.includes('2'));
}

{
  // `docker` aceito (raiz na whitelist) — AUD-004/H11 apontam o risco.
  const r = await execSafe('docker --version', process.cwd());
  // docker pode não existir no ambiente; o que importa é NÃO ser barrado pela whitelist
  const naoBarrado = !(/não permitido pela whitelist/.test((r.stderr ?? '') + (r.stdout ?? '')));
  c.legacy('AUD-004', 'execSafe: `docker` aceito pela whitelist', naoBarrado, r.stderr.slice(0, 80));
}

c.end();
