#!/usr/bin/env node
/**
 * check-arg-validator.mjs — PHASE-02 U4: validação de argumentos pelo
 * `inputSchema` + `argRules`. Positivo: objeto válido passa; Negativo:
 * tipo errado, obrigatório ausente, enum, pattern, maxLength, regra que falha
 * → `invalid_args`; esquema exótico (oneOf) → recusa com motivo (não aprovado).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { validateArgs } = await import(path.join(RAIZ, 'dist', 'tools', 'ArgValidator.js'));

const c = checker('check-arg-validator');

const schema = {
  type: 'object',
  properties: {
    path: { type: 'string', maxLength: 100 },
    mode: { enum: ['read', 'write'] },
    id: { type: 'integer' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['path'],
};

c.ok('válido passa', validateArgs(schema, { path: 'a.txt', mode: 'read', id: 1, tags: ['x'] }).ok === true);

const bad = (args, s = schema) => {
  const r = validateArgs(s, args);
  return !r.ok && r.error === 'invalid_args';
};

c.ok('obrigatório ausente → invalid_args', bad({}));
c.ok('tipo errado (string esperada) → invalid_args', bad({ path: 42 }));
c.ok('integer com float → invalid_args', bad({ path: 'a', id: 1.5 }));
c.ok('enum fora → invalid_args', bad({ path: 'a', mode: 'delete' }));
c.ok('maxLength excedido → invalid_args', bad({ path: 'x'.repeat(101) }));
c.ok('array com item errado → invalid_args', bad({ path: 'a', tags: [1] }));
c.ok('pattern não casa → invalid_args', bad({ path: 'a' }, { type: 'object', properties: { path: { type: 'string', pattern: '^[a-z]+\.txt$' } }, required: ['path'] }));
c.ok('argRule que falha → invalid_args', !validateArgs({ type: 'object', properties: { q: { type: 'string' } } }, { q: 'drop table' }, { q: '^(select|insert) ' }).ok);
c.ok('argRule que passa → ok', validateArgs({ type: 'object', properties: { q: { type: 'string' } } }, { q: 'select id' }, { q: '^(select|insert) ' }).ok === true);
c.ok('oneOf é recusado explicitamente (não aprovado em silêncio)', (() => { const r = validateArgs({ type: 'object', properties: { a: { oneOf: [{ type: 'string' }] } } }, { a: 'x' }); return !r.ok && /não suportado/.test(r.reason); })());
c.end();
