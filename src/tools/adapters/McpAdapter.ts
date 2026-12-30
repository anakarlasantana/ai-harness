/**
 * PHASE-02 U5 — `McpAdapter`: único lugar do código que chama `callTool` de um
 * servidor MCP. O servidor sobe sob demanda (primeira chamada autorizada) e o
 * catálogo fica em cache por `schemaHash`. `killAll` mantém a garantia anti-zumbi.
 */
import { McpClient } from '../../mcp/McpClient.js';
import type { McpRegistry, ServerConfig } from '../../mcp/McpRegistry.js';
import type { JSONSchema } from '../../providers/LLMProvider.js';

/** Ferramenta crua como o servidor MCP anunciou. */
export interface McpRawTool {
  name: string;
  description?: string;
  inputSchema?: JSONSchema;
}

export interface McpCallResult {
  isError: boolean;
  content: unknown;
  structuredContent?: unknown;
}

export class McpAdapter {
  private readonly clients = new Map<string, McpClient>();
  private readonly pids = new Set<number>();
  private readonly catalog = new Map<string, McpRawTool[]>();

  constructor(private readonly registry: McpRegistry) {}

  /** Lista as ferramentas de um servidor — sobe o servidor SÓ aqui (sob demanda). */
  async listTools(serverName: string): Promise<McpRawTool[]> {
    const cache = this.catalog.get(serverName);
    if (cache) return cache;

    const server = this.registry.get(serverName);
    if (!server) throw new Error(`servidor MCP "${serverName}" não está declarado`);

    const client = await this.ensure(server);
    const tools = (await client.listTools()) as McpRawTool[];
    this.catalog.set(serverName, tools);
    return tools;
  }

  /**
   * Chama a ferramenta; o cliente é criado na primeira chamada autorizada.
   * Com `timeoutMs`, o PRÓPRIO adaptador estoura e descarta o cliente — uma
   * chamada pendente segura sockets no SDK, e o timeout do chamador
   * (`Promise.race`) não chega aqui para limpar (T-05: o servidor é
   * reiniciado na próxima chamada).
   */
  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<McpCallResult> {
    const server = this.registry.get(serverName);
    if (!server) throw new Error(`servidor MCP "${serverName}" não está declarado`);
    const client = await this.ensure(server);
    const chamada = client.callTool(toolName, args) as Promise<McpCallResult>;
    if (!timeoutMs) {
      try {
        return await chamada;
      } catch (err) {
        await this.drop(server.name);
        throw err;
      }
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(Object.assign(new Error(`timeout após ${timeoutMs}ms`), { name: 'AbortError' })), timeoutMs);
    });
    try {
      return await Promise.race([chamada, timeout]);
    } catch (err) {
      await this.drop(server.name);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Descarta um cliente (fecha transporte e apaga o pid) sem descartar o catálogo. */
  private async drop(serverName: string): Promise<void> {
    const client = this.clients.get(serverName);
    if (!client) return;
    this.clients.delete(serverName);
    try {
      await client.close();
    } catch {
      /* já fechado */
    }
    const pid = client.pid;
    if (pid) {
      this.pids.delete(pid);
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* já morto */
      }
    }
  }

  /** Interface `invoke` que o `ToolExecutor` consome (mesma chamada com timeout). */
  invoke(serverName: string, toolName: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    return this.callTool(serverName, toolName, args, timeoutMs) as Promise<unknown>;
  }

  /** Invalida o catálogo (ex.: notifications/tools/list_changed). */
  invalidate(serverName?: string): void {
    if (serverName) this.catalog.delete(serverName);
    else this.catalog.clear();
  }

  private async ensure(server: ServerConfig): Promise<McpClient> {
    const existente = this.clients.get(server.name);
    if (existente) return existente;
    const client = new McpClient(server);
    await client.connect();
    this.clients.set(server.name, client);
    const pid = client.pid;
    if (pid) this.pids.add(pid);
    return client;
  }

  /** Fecha os transportes e re-apaga os pids (anti-zumbi). */
  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.clients.values()].map((c) => c.close()));
    this.clients.clear();
    this.catalog.clear();
    for (const pid of this.pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* já morto */
      }
    }
    this.pids.clear();
  }
}
