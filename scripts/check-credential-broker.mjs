#!/usr/bin/env node
/**
 * check-credential-broker.mjs — PHASE-01A U4 (AUD-006): o CredentialBroker monta
 * o ambiente mínimo por consumidor: só `baseEnv` + credenciais declaradas.
 * `FAKE_SECRET` (não declarada) NUNCA entra no filho.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { envFor, grantedKeys } = await import(path.join(RAIZ, 'dist', 'security', 'CredentialBroker.js'));

const c = checker('check-credential-broker');

// Fonte de ambiente de teste com um segredo não declarado.
const FONTE = {
  PATH: '/usr/bin:/bin',
  HOME: '/home/teste',
  LANG: 'C.UTF-8',
  TERM: 'xterm',
  FAKE_SECRET: 'sk-fake-nao-deve-vazar',
  AZURE_DEVOPS_PAT: 'pat-declarado',
};

// ── baseEnv mínimo: FAKE_SECRET ausente ─────────────────────────────────────
{
  const env = envFor({}, { kind: 'mcp', name: 'x' }, FONTE);
  c.ok('baseEnv: PATH/HOME/LANG/TERM presentes', env.PATH && env.HOME && env.LANG && env.TERM ? true : false, JSON.stringify(Object.keys(env)));
  c.ok('FAKE_SECRET ausente sem declaração (negação por padrão)', env.FAKE_SECRET === undefined, String(env.FAKE_SECRET));
}

// ── credencial declarada presente ───────────────────────────────────────────
{
  const policy = { credentials: { 'mcp:azure-devops': ['AZURE_DEVOPS_PAT'] } };
  const env = envFor(policy, { kind: 'mcp', name: 'azure-devops' }, FONTE);
  c.ok('credencial declarada presente', env.AZURE_DEVOPS_PAT === 'pat-declarado');
  c.ok('FAKE_SECRET continua ausente mesmo com credencial declarada', env.FAKE_SECRET === undefined);
}

// ── curinga exec:* ──────────────────────────────────────────────────────────
{
  const policy = { credentials: { 'exec:*': ['AZURE_DEVOPS_PAT'] } };
  const env = envFor(policy, { kind: 'exec', name: 'test' }, FONTE);
  c.ok('curinga exec:* concede a credencial', env.AZURE_DEVOPS_PAT === 'pat-declarado');
}

// ── específico vence curinga (não soma) ─────────────────────────────────────
{
  const policy = { credentials: { 'exec:*': ['AZURE_DEVOPS_PAT'], 'exec:test': ['AZURE_DEVOPS_PAT', 'FAKE_SECRET'] } };
  const env = envFor(policy, { kind: 'exec', name: 'test' }, FONTE);
  c.ok('consumidor específico só com as credenciais DECLARADAS (não o curinga)', env.FAKE_SECRET === 'sk-fake-nao-deve-vazar');
}

// ── baseEnv customizado + sufixo opcional `?` ───────────────────────────────
{
  const policy = { baseEnv: ['PATH', 'HOME', 'NODE_OPTIONS?'] };
  const env = envFor(policy, { kind: 'provider', name: 'kiro' }, { PATH: '/bin', HOME: '/h' });
  const keys = grantedKeys(policy, { kind: 'provider', name: 'kiro' });
  c.ok('sufixo `?` removido do nome', keys.includes('NODE_OPTIONS') && !keys.includes('NODE_OPTIONS?'), keys.join(','));
}

c.end();
