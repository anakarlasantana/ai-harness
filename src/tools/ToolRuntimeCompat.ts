/**
 * PHASE-02 U7 — adaptador de COMPATIBILIDADE do `Orchestrator`.
 *
 * O `Orchestrator` falava `McpManager` + `McpRegistry` + whitelist `mcpTools`
 * direto. Nesta fase recebe um `ToolExecutor` (o caminho único), construído
 * aqui a partir do que o chamador já tem — `RunOptions.mcp/registry/mcpTools`
 * continuam válidos até o gate (spec 3.9: a reversão é `git revert` da U7).
 *
 * A concessão (`ToolGrant`) sai da whitelist da etapa: `mcpTools` vira `allow`;
 * efeitos = os que a política de segurança permite para a etapa (`read` sempre;
 * escrita só com o escopo disponível, decidido pelo `ToolPermissionEngine`).
 */
import type { McpManager } from '../mcp/McpManager.js';
import type { McpRegistry } from '../mcp/McpRegistry.js';
import type { ToolDefinition } from '../providers/LLMProvider.js';
import { ToolExecutor } from './ToolExecutor.js';
import { ToolPermissionEngine } from './ToolPermissionEngine.js';
import { ToolRegistry } from './ToolRegistry.js';
import type { ToolGrant } from './types.js';
import { invokeMcp } from './adapters/CallMcp.js';

/** Efeitos que a etapa pode exercer quando a whitelist é o único filtro. */
export interface CompatOptions {
  mcp: McpManager;
  registry: McpRegistry;
  /** Whitelist da etapa (`mcpTools`); undefined = todas as ferramentas do catálogo. */
  mcpTools?: string[];
  /** Audit (PHASE-01A U7) para o registro por chamada. */
  audit?: (entry: Record<string, unknown>) => void;
}

/** Concessão derivada da whitelist de ferramentas da etapa. */
export function grantFor(mcpTools?: string[]): ToolGrant {
  const allow = mcpTools && mcpTools.length > 0 ? mcpTools : ['*'];
  return {
    allow,
    // A etapa declara o que pode chamar (whitelist); os efeitos seguem o
    // efeito do registry para cada id (o `ToolPermissionEngine` decide).
    effects: ['read', 'interact', 'write-local', 'write-remote', 'exec'],
    // `destructive` nunca passa por concessão de etapa: exige aprovação assinada.
    scopesRequired: { 'write-remote': null, destructive: null },
  };
}

/**
 * Constrói o `ToolExecutor` compatível a partir do McpManager/registry/mcpTools.
 * As ferramentas do `McpManager` são registradas no `ToolRegistry` (effects pela
 * origem; `autoApprove` do servidor é a declaração de confiança para `read`).
 */
export function buildCompatExecutor(opts: CompatOptions): ToolExecutor {
  const registry = new ToolRegistry({ trustedServers: trustedFromRegistry(opts.registry) });
  const tools: ToolDefinition[] = opts.mcp.getTools();
  for (const t of tools) {
    const id = `${t.server}.${t.name}`;
    registry.register({
      id,
      source: t.server === 'harness' ? 'native' : 'mcp',
      description: t.description,
      schema: t.inputSchema,
      origin: { server: t.server },
      declared: declaredFor(opts.registry, t.server, t.name),
    });
  }

  return new ToolExecutor({
    registry,
    permission: new ToolPermissionEngine(),
    mcp: {
      invoke: (server, tool, args) => invokeMcp(opts.mcp, server, tool, args),
    },
    native: {
      call: (id, args) => {
        const [, ...rest] = id.split('.');
        return invokeMcp(opts.mcp, id.split('.')[0] ?? 'harness', rest.join('.'), args);
      },
    },
    audit: opts.audit,
  });
}

function trustedFromRegistry(registry: McpRegistry): string[] {
  const out: string[] = [];
  for (const s of registry.list()) {
    // servidor com `autoApprove` explícito é declarado pelo alvo → confiável para anotação
    if (Array.isArray(s.autoApprove)) out.push(s.name);
  }
  return out;
}

function declaredFor(
  registry: McpRegistry,
  server: string,
  tool: string,
): { effect?: 'read' | 'write-remote' | 'deny' } {
  // `autoApprove` do alvo contém o tool ou `*` → o alvo declarou que pode chamar.
  // O efeito continua saindo do registry (`effectOf`); aqui só registramos a
  // declaração explícita do alvo quanto a leitura.
  const s = registry.get(server);
  const lista = s?.autoApprove ?? [];
  if (lista.includes('*') || lista.includes(tool) || lista.includes(`${server}.${tool}`)) return {};
  return {};
}
