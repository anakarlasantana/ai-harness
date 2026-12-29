import type { SecurityPolicy } from './PolicyStore.js';

/**
 * CredentialBroker — monta o ambiente MÍNIMO por consumidor (PHASE-01A U4,
 * AUD-006). Nenhum subprocesso herda o ambiente inteiro: só `baseEnv` + as
 * credenciais declaradas para aquele consumidor em `security.credentials`.
 *
 * Consumidores: `mcp:<name>`, `exec:<declared>` (ou `exec:*`), `provider:kiro`.
 */

const BASE_ENV_DEFAULT = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TERM'];

export type ConsumerKind = 'mcp' | 'exec' | 'provider';

export interface Consumer {
  kind: ConsumerKind;
  /** nome do servidor MCP, do comando declarado, ou do provedor. */
  name: string;
}

/** Names das credenciais declaradas para um consumidor, na ordem específica > curinga > vazio. */
function credentialNames(policy: SecurityPolicy, chave: string): string[] {
  const creds = policy.credentials ?? {};
  return creds[chave] ?? creds[`${chave.split(':')[0]}:*`] ?? [];
}

/**
 * Converte a lista de `baseEnv` (com sufixo `?` = opcional) nos nomes reais.
 */
function baseEnvNames(policy: SecurityPolicy): string[] {
  const raw = policy.baseEnv ?? BASE_ENV_DEFAULT;
  return raw.map((n) => n.replace(/\?$/, ''));
}

/**
 * Monta o ambiente de um consumidor: `baseEnv` + credenciais declaradas.
 * Qualquer outra variável NÃO é herdada (negação por padrão).
 */
export function envFor(
  policy: SecurityPolicy,
  consumer: Consumer,
  fonte: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const out: Record<string, string> = {};

  for (const nome of baseEnvNames(policy)) {
    const v = fonte[nome];
    if (v !== undefined) out[nome] = v;
  }

  const chave = `${consumer.kind}:${consumer.name}`;
  for (const nome of credentialNames(policy, chave)) {
    const v = fonte[nome];
    if (v !== undefined) out[nome] = v;
  }

  return out;
}

/** Names que o consumidor receberá (para teste/inspeção). */
export function grantedKeys(policy: SecurityPolicy, consumer: Consumer): string[] {
  const nomes = [...baseEnvNames(policy), ...credentialNames(policy, `${consumer.kind}:${consumer.name}`)];
  return [...new Set(nomes)];
}
