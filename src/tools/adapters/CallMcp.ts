/**
 * PHASE-02 U7 — único lugar que invoca o `callTool` do `McpManager`.
 *
 * Critério 1 da spec: nenhum `callTool(` fora de `src/tools/adapters/`. Todo
 * chamador (ToolExecutor, Orchestrator no caminho compatível, publicação no
 * card) passa por aqui.
 */
import type { McpManager } from '../../mcp/McpManager.js';

/** Invoca uma ferramenta no McpManager (adapter único). */
export function invokeMcp(
  mcp: Pick<McpManager, 'callTool'>,
  server: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return mcp.callTool(server, tool, args);
}
