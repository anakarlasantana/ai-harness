/**
 * PHASE-02 U1 — `ToolRegistry`: origem do efeito de cada ferramenta.
 *
 * O efeito NÃO é opinião do modelo nem do servidor: segue a ordem da validação
 * D5 (plano 8.2):
 *   1. declaração do alvo (`mcpServers.<srv>.tools.<tool>.effect`,
 *      `security.commands`, `http.<id>`);
 *   2. anotação MCP (`readOnlyHint`/`destructiveHint`) — SÓ de servidor em
 *      `trustedServers` (servidor não confiável não decide o próprio efeito);
 *   3. heurística `get_/list_/search_/read_` = `read` (só para permitir leitura);
 *   4. senão `write-remote` (o padrão fecha, não abre).
 */
import { createHash } from 'node:crypto';
import type { JSONSchema } from '../providers/LLMProvider.js';
import type { ToolEffect, ToolEntry, ToolOrigin, ToolSource } from './types.js';

/** Declaração de uma ferramenta pelo alvo (forma mínima aceita). */
export interface DeclaredTool {
  effect?: ToolEffect;
  /** `idempotent` declarado; ausente = false (escrita não é repetível). */
  idempotent?: boolean;
  argRules?: Record<string, string>;
  timeoutMs?: number;
  maxResultBytes?: number;
}

/** Entrada bruta: o que o servidor MCP anunciou + o que o alvo declarou. */
export interface RawTool {
  id: string;
  source: ToolSource;
  description?: string;
  schema?: JSONSchema;
  outputSchema?: JSONSchema;
  origin?: ToolOrigin;
  /** Anotação MCP — só vale se o servidor estiver em `trustedServers`. */
  annotation?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  /** Declaração do alvo para esta ferramenta. */
  declared?: DeclaredTool;
  /** A ferramenta declara escrita mesmo com anotação `readOnlyHint`. */
  writes?: boolean;
}

/** Defaults de tempo e tamanho do resultado (sobrescritos pela declaração). */
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RESULT_BYTES = 256 * 1024;

/** Heurística de leitura (D5 item 3): só permite leitura; não promove escrita. */
const READ_HEURISTIC = /^(get|list|search|read|find|describe|count|show)_?/i;

/** Hash estável do schema (chaves ordenadas) — invalida cache do catálogo. */
export function hashSchema(schema: unknown): string {
  const normalizado = JSON.stringify(schema ?? null, Object.keys(schema ?? {}).sort());
  return createHash('sha256').update(normalizado).digest('hex');
}

export class ToolRegistry {
  private readonly entries = new Map<string, ToolEntry>();

  constructor(
    private readonly opts: {
      /** Servidores MCP em que a anotação decide o efeito (confiança explícita). */
      trustedServers?: string[];
    } = {},
  ) {}

  /**
   * Efeito pela origem (D5 8.2): declaração do alvo > anotação de servidor
   * confiável > heurística de leitura > `write-remote`.
   */
  static effectOf(raw: RawTool, trustedServers: string[] = []): ToolEffect {
    const declarado = raw.declared?.effect;
    if (declarado) return declarado;

    const servidor = raw.origin?.server;
    const confiaVel = !!servidor && trustedServers.includes(servidor);
    if (confiaVel && raw.annotation) {
      if (raw.annotation.destructiveHint === true) return 'destructive';
      if (raw.annotation.readOnlyHint === true) return 'read';
    }

    const bare = raw.id.includes('.') ? raw.id.split('.').slice(1).join('.') : raw.id;
    if (READ_HEURISTIC.test(bare) && raw.writes !== true) return 'read';

    return 'write-remote';
  }

  /** Registra uma ferramenta (ou substitui pelo mesmo id). */
  register(raw: RawTool): ToolEntry {
    const trusted = this.opts.trustedServers ?? [];
    const effect = ToolRegistry.effectOf(raw, trusted);
    const schema: JSONSchema = raw.schema ?? { type: 'object', properties: {} };
    const entry: ToolEntry = {
      id: raw.id,
      source: raw.source,
      schema,
      ...(raw.outputSchema ? { outputSchema: raw.outputSchema } : {}),
      effect,
      idempotent: raw.declared?.idempotent === true,
      argRules: raw.declared?.argRules,
      timeoutMs: raw.declared?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxResultBytes: raw.declared?.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES,
      schemaHash: hashSchema(schema),
      origin: raw.origin ?? {},
      description: raw.description,
    };
    this.entries.set(entry.id, entry);
    return entry;
  }

  registerAll(raws: RawTool[]): ToolEntry[] {
    return raws.map((r) => this.register(r));
  }

  get(id: string): ToolEntry | undefined {
    return this.entries.get(id);
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  all(): ToolEntry[] {
    return [...this.entries.values()];
  }

  clear(): void {
    this.entries.clear();
  }
}
