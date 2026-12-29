import { z } from 'zod';

/**
 * PolicyStore — fonte única da política de segurança do alvo (PHASE-01A, U2).
 *
 * Lê o bloco `security` do `.harness/context.json` (campo opcional) e o valida
 * com zod `.strict()`: campo desconhecido é erro. A ausência do bloco devolve
 * uma política vazia (comportamento seguro novo — negação por padrão).
 *
 * Princípio (master spec §4): o MODELO decide o quê; a infraestrutura decide se
 * pode. A política vive no alvo (`context.json`), nunca no código do harness.
 */

/** Efeito declarado de uma ferramenta MCP (usado para decisão de negação). */
export type ToolEffect = 'read' | 'interact' | 'write-local' | 'write-remote' | 'deny';

export interface CommandSpec {
  /** argv em modelo fixo (o primeiro token é o binário; `{files}` é expandido). */
  argv: string[];
}

export interface ToolPolicy {
  /** `read`, `interact`, `write-local`, `write-remote` ou `deny`. */
  effect?: ToolEffect;
  /** Regras de validação de argumentos (nome → regex). */
  args?: Record<string, string>;
}

const CommandSpecSchema = z.object({
  argv: z.array(z.string().min(1)).min(1),
});

const ToolPolicySchema = z.object({
  effect: z.enum(['read', 'interact', 'write-local', 'write-remote', 'deny']).optional(),
  args: z.record(z.string(), z.string()).optional(),
});

/** Bloco `security` do contrato do alvo (todos os campos opcionais). */
export const SecurityPolicySchema = z
  .object({
    /** Comandos declarados (ex.: `{ "test": ["npx","vitest","run"] }`). */
    commands: z.record(z.string(), CommandSpecSchema).optional(),
    /** Credenciais por consumidor (ex.: `{ "mcp:azure-devops": ["AZURE_DEVOPS_PAT"] }`). */
    credentials: z.record(z.string(), z.array(z.string())).optional(),
    /** Ambiente mínimo herdado (nomes de variáveis). `NODE_OPTIONS?` = condicional. */
    baseEnv: z.array(z.string()).optional(),
    /** Modo de falha por classe crítica (`closed` = falha fechada; `open` = libera). */
    failMode: z
      .record(z.enum(['remote-write', 'destructive', 'exec', 'read']), z.enum(['closed', 'open']))
      .optional(),
    /** Binários confiáveis do Kiro (`{ "kiro": ["~/.local/bin/kiro-cli"] }`). */
    trustedBinaries: z.record(z.string(), z.array(z.string())).optional(),
  })
  .strict();

export type SecurityPolicy = z.infer<typeof SecurityPolicySchema>;

/** Política vazia (sem bloco `security` no alvo): negação por padrão. */
export function emptyPolicy(): SecurityPolicy {
  return {};
}

/**
 * Carrega e valida a política do alvo. Nunca lança por política ausente/malformada:
 * devolve `{ policy, problems }` — o chamador decide o failMode (closed/block).
 */
export function loadPolicy(
  raw: unknown,
): { policy: SecurityPolicy; problems: string[] } {
  if (raw === undefined || raw === null) return { policy: emptyPolicy(), problems: [] };
  const parsed = SecurityPolicySchema.safeParse(raw);
  if (parsed.success) return { policy: parsed.data, problems: [] };
  const problems = parsed.error.issues.map(
    (i) => `[security] ${i.path.join('.') || '(root)'}: ${i.message}`,
  );
  return { policy: emptyPolicy(), problems };
}

/** Modo de falha para uma classe crítica (default `closed` = fail-closed). */
export function failModeFor(policy: SecurityPolicy, cls: 'remote-write' | 'destructive' | 'exec' | 'read'): 'closed' | 'open' {
  return policy.failMode?.[cls] ?? 'closed';
}
