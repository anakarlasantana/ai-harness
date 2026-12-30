#!/usr/bin/env node
/**
 * check-templates-lock.mjs — PHASE-01C passo 4 (AUD-018): procedência de
 * templates/skills. `templates.lock` tem o sha256 por arquivo de `templates/**`
 * (kiro-v5, audit, spec, projeto-harness — todo o material que o harness lê ou
 * entrega ao alvo).
 * Reprova: arquivo do lock com hash diferente; arquivo novo fora do lock; arquivo
 * do lock que sumiu.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const c = checker('check-templates-lock');
const LOCK = path.join(RAIZ, 'templates.lock');
const DIR = path.join(RAIZ, 'templates');

c.ok('templates.lock existe', existsSync(LOCK));

function walk(d, a = []) {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) walk(p, a);
    else a.push(p);
  }
  return a;
}

if (existsSync(LOCK)) {
  const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
  const esperado = lock.files || {};
  const atuais = walk(DIR).map((p) => path.relative(RAIZ, p).split(path.sep).join('/'));
  const fora = atuais.filter((f) => !(f in esperado));
  c.ok('nenhum arquivo de templates fora do lock (AUD-018)', fora.length === 0, fora.slice(0, 5).join(', '));
  let divergentes = [];
  for (const f of atuais) {
    if (!(f in esperado)) continue;
    const h = createHash('sha256').update(readFileSync(path.join(RAIZ, f))).digest('hex');
    if (h !== esperado[f]) divergentes.push(f);
  }
  c.ok('nenhum prompt/template alterado sem atualizar o lock', divergentes.length === 0, divergentes.slice(0, 5).join(', '));
  const sumidos = Object.keys(esperado).filter((f) => !existsSync(path.join(RAIZ, f)));
  c.ok('nenhum arquivo do lock que sumiu', sumidos.length === 0, sumidos.slice(0, 5).join(', '));
}

c.end();
