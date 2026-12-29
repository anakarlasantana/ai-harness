#!/usr/bin/env node
/**
 * check-redactor.mjs — PHASE-01A U2 (AUD-015): cada padrão de segredo é redigido;
 * texto comum é preservado; `redactSecrets` redige o valor de variável marcada.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { redact, redactSecrets } = await import(path.join(RAIZ, 'dist', 'security', 'Redactor.js'));

const c = checker('check-redactor');

const casos = [
  ['sk-', 'chave sk-abc123def456ghi789'],
  ['ghp_', 'token ghp_ABCDEFGHIJKLMNOP123456'],
  ['github_pat_', 'pat github_pat_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef'],
  ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
  ['bearer', 'Authorization: Bearer abcdefghijklmnop123456'],
  ['akia', 'AKIAIOSFODNN7EXAMPLE'],
  ['slack', 'xoxb-123456789012-abcdefghijklmnop'],
  ['url', 'https://x.com?password=secret123&foo=bar'],
];

for (const [nome, texto] of casos) {
  const out = redact(texto);
  c.ok(`redigiu ${nome}`, out.includes('[REDACTED') && !out.includes(texto.split(' ').pop() ?? ''), out);
}

// texto comum preservado
const comum = redact('o gato subiu no telhado e desceu');
c.ok('texto comum preservado', comum === 'o gato subiu no telhado e desceu');

// redactSecrets: variável marcada tem o valor redigido
const comSegredo = redactSecrets('FAKE_SECRET=sk-top-top-secret', ['FAKE_SECRET']);
c.ok('redactSecrets redige valor de variável marcada', comSegredo === 'FAKE_SECRET=[REDACTED]' && !comSegredo.includes('top-top-secret'), comSegredo);

// variável não marcada é preservada
c.ok('variável não marcada preservada', redactSecrets('OTHER=x', ['FAKE_SECRET']) === 'OTHER=x');

c.end();
