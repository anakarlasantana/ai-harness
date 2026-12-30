/**
 * PHASE-02 (Tool Runtime) — contratos únicos da chamada de ferramenta.
 *
 * Independente de provedor: o mesmo `ToolEntry` serve ao MCP, ao CLI declarado,
 * ao HTTP declarado e às ferramentas nativas do harness. O efeito (`ToolEffect`)
 * é a fonte da decisão de permissão; a origem dele está documentada em
 * `ToolRegistry.effectOf` (validação D5, plano 8.2).
 */
import type { JSONSchema } from '../providers/LLMProvider.js';

/** Efeito da ferramenta — o que o harness precisa saber para permitir ou negar. */
export type ToolEffect =
  | 'read'
  | 'interact'
  | 'write-local'
  | 'write-remote'
  | 'exec'
  | 'destructive'
  | 'deny';

export type ToolSource = 'mcp' | 'cli' | 'http' | 'native';

export interface ToolOrigin {
  server?: string;
  /** Versão do pacote/servidor (cache de catálogo por versão). */
  version?: string;
}

/** Uma ferramenta no catálogo — o que o roteador e o executor consomem. */
export interface ToolEntry {
  /** Id canônico `srv.tool` (ou `harness.tool` para nativas). */
  id: string;
  source: ToolSource;
  schema: JSONSchema;
  /** Schema do resultado (quando declarado): discordância → invalid_result. */
  outputSchema?: JSONSchema;
  effect: ToolEffect;
  idempotent: boolean;
  /** Regras de argumento (nome → regex), validadas pelo `ArgValidator`. */
  argRules?: Record<string, string>;
  timeoutMs: number;
  maxResultBytes: number;
  /** sha256 do schema normalizado — invalida o cache do catálogo. */
  schemaHash: string;
  origin: ToolOrigin;
  description?: string;
}

/** Concessão da etapa/agente: o que esta sessão pode chamar. */
export interface ToolGrant {
  /** ids ou globs (ex.: `github.list_*`, `harness.*`). Vazio = nada. */
  allow: string[];
  effects: ToolEffect[];
  /** Escopo exigido por efeito (null = não exige). */
  scopesRequired: Partial<Record<ToolEffect, string | null>>;
}

export interface ToolContext {
  traceId: string;
  taskId: string;
  agentId: string;
  parentId: string | null;
  stage: string;
  grant: ToolGrant;
  signal: AbortSignal;
}

export type ToolError =
  | 'unknown_tool'
  | 'denied'
  | 'invalid_args'
  | 'timeout'
  | 'server_unavailable'
  | 'invalid_result'
  | 'tool_error'
  | 'cancelled';

export type ToolOutcome =
  | { ok: true; content: string; bytes: number; truncated: boolean; resultHash: string }
  | { ok: false; error: ToolError; reason: string };

/** Concessão vazia (negação por padrão). */
export function emptyGrant(): ToolGrant {
  return { allow: [], effects: [], scopesRequired: {} };
}
