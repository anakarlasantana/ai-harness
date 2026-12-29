#!/usr/bin/env node
/**
 * check-security-policy.mjs — PHASE-01A U2: PolicyStore valida o bloco `security`
 * com zod `.strict()` (campo desconhecido reprova) e a ausência devolve vazio.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { loadPolicy, failModeFor, emptyPolicy } = await import(path.join(RAIZ, 'dist', 'security', 'PolicyStore.js'));

const c = checker('check-security-policy');

// ausência → vazio, sem problema
{
  const r = loadPolicy(undefined);
  c.ok('ausência: política vazia, 0 problema', Object.keys(r.policy).length === 0 && r.problems.length === 0);
}

// contrato válido (caso de leitura do IN) passa
{
  const r = loadPolicy({
    commands: { test: { argv: ['npx', 'vitest', 'run'] } },
    credentials: { 'mcp:azure-devops': ['AZURE_DEVOPS_PAT'] },
    baseEnv: ['PATH', 'HOME', 'LANG'],
    failMode: { 'remote-write': 'closed', destructive: 'closed', exec: 'closed', read: 'open' },
    trustedBinaries: { kiro: ['~/.local/bin/kiro-cli'] },
  });
  c.ok('contrato válido passa', r.problems.length === 0 && r.policy.commands?.test?.argv?.[0] === 'npx');
}

// campo desconhecido reprova (strict)
{
  const r = loadPolicy({ commands: { test: { argv: ['npx'] } }, campoInesperado: true });
  c.ok('campo desconhecido reprova (strict)', r.problems.length > 0 && r.problems[0].includes('campoInesperado'), r.problems[0]);
}

// malformado → vazio + problema (fail-closed pelo chamador)
{
  const r = loadPolicy({ commands: { test: { argv: [] } } });
  c.ok('argv vazio reprova', r.problems.length > 0);
}

// failModeFor default = closed
{
  c.ok('failModeFor default closed', failModeFor(emptyPolicy(), 'exec') === 'closed');
  c.ok('failModeFor respeita open', failModeFor({ failMode: { exec: 'open' } }, 'exec') === 'open');
}

c.end();
