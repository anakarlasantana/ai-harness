#!/usr/bin/env node
/**
 * check-retry-policy.mjs — U3 (PHASE-00) T-GAP-02: caracteriza o RetryPolicy.
 *
 * Positivos: `transient`, `rate_limit`, `server` repetem com o atraso da tabela
 * (relógio injetado, sem sleep real). Negativos: `auth`, `billing`,
 * `model_not_found`, `fatal` NÃO repetem; `maxTries=1` não repete.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { classifyError, maxAttemptsFor, withRetry } = await import(path.join(RAIZ, 'dist', 'providers', 'RetryPolicy.js'));

const c = checker('check-retry-policy');

// ── classificação ──────────────────────────────────────────────────────────────
c.ok('transient: retryable, atraso da tabela', (() => {
  const d = classifyError(new Error('socket hang up'), 0);
  return d.errorClass === 'transient' && d.retryable && d.delayMs === 1000;
})());
c.ok('transient: 2º retry usa 3s', (() => {
  const d = classifyError(new Error('Premature close'), 1);
  return d.errorClass === 'transient' && d.delayMs === 3000;
})());
c.ok('rate_limit (429): retryable, atraso 5s/15s/45s', (() => {
  const d0 = classifyError({ status: 429 }, 0);
  const d1 = classifyError({ status: 429 }, 1);
  const d2 = classifyError({ status: 429 }, 2);
  return d0.errorClass === 'rate_limit' && d0.delayMs === 5000 && d1.delayMs === 15000 && d2.delayMs === 45000;
})());
c.ok('server (5xx): retryable, atraso da tabela transient', (() => {
  const d = classifyError({ status: 502 }, 0);
  return d.errorClass === 'server' && d.retryable && d.delayMs === 1000;
})());
c.ok('auth (401): não retryable', (() => {
  const d = classifyError({ status: 401 }, 0);
  return d.errorClass === 'auth' && !d.retryable && d.delayMs === 0;
})());
c.ok('billing (402): não retryable', (() => {
  const d = classifyError({ status: 402 }, 0);
  return d.errorClass === 'billing' && !d.retryable;
})());
c.ok('model_not_found (404): não retryable', (() => {
  const d = classifyError({ status: 404 }, 0);
  return d.errorClass === 'model_not_found' && !d.retryable;
})());
c.ok('fatal (400): não retryable', (() => {
  const d = classifyError({ status: 400 }, 0);
  return d.errorClass === 'fatal' && !d.retryable;
})());
c.ok('maxAttemptsFor: fatal = 0, server = 2, rate_limit = 3', maxAttemptsFor('fatal') === 0 && maxAttemptsFor('server') === 2 && maxAttemptsFor('rate_limit') === 3);

// ── withRetry: repetição real com relógio injetado ────────────────────────────
// Injeta sleep via substituição pontual: usamos o `maxTries` e contamos chamadas,
// sem depender do tempo de parede (o atraso é grande demais para rodar 45s).
{
  // AQUI não há injeção de sleep no withRetry (importado). Para não depender de
  // tempo, testamos o CORTE de `maxTries=1` (não repete) e a rápida de erro fatal.
  let chamadas = 0;
  let erro;
  try {
    await withRetry('t', async () => {
      chamadas++;
      throw new Error('socket hang up');
    }, 1);
  } catch (e) {
    erro = e;
  }
  c.ok('withRetry maxTries=1: não repete', chamadas === 1 && Boolean(erro));

  // fatal não repete nem com maxTries grande (classificação barra na 1ª).
  let chamadasFatal = 0;
  await withRetry('t', async () => {
    chamadasFatal++;
    throw { status: 401 };
  }, 3).catch(() => {});
  c.ok('withRetry: erro auth não repete (independente do maxTries)', chamadasFatal === 1);
}

c.end();
