/**
 * PHASE-02 U8 — `ToolDiscovery`: busca mínima (BM25 local, sem dependência).
 *
 * `search(query, ctx, limit)` só devolve ferramentas que a CONCESSÃO permite
 * (T-01: com concessão de leitura, nenhuma `write-remote` no resultado).
 * O ranking é BM25 sobre id + descrição.
 */
import { ToolPermissionEngine } from './ToolPermissionEngine.js';
import type { ToolEntry, ToolGrant } from './types.js';
import type { ToolRegistry } from './ToolRegistry.js';

export interface DiscoveryHit {
  id: string;
  description: string;
  score: number;
  effect: string;
}

/** Tokens simples (minúsculas, alfanuméricos). */
function tokens(texto: string): string[] {
  return (texto.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter((t) => t.length > 1);
}

export class ToolDiscovery {
  constructor(private readonly registry: ToolRegistry) {}

  /** Só entre ids permitidos pela concessão (T-01). */
  search(query: string, grant: ToolGrant, limit = 8): DiscoveryHit[] {
    const permitidos = this.registry
      .all()
      .filter((e) => ToolPermissionEngine.granted(grant, e.id))
      .filter((e) => grant.effects.includes(e.effect));
    if (permitidos.length === 0) return [];

    const docs = permitidos.map((e) => ({ entry: e, toks: tokens(`${e.id} ${e.description ?? ''}`) }));
    const q = tokens(query);
    if (q.length === 0) {
      return docs.slice(0, limit).map(({ entry }) => this.hit(entry, 0));
    }

    // BM25 simplificado (k1=1.2, b=0.75)
    const avgdl = docs.reduce((s, d) => s + d.toks.length, 0) / docs.length;
    const df = new Map<string, number>();
    for (const d of docs) for (const t of new Set(d.toks)) df.set(t, (df.get(t) ?? 0) + 1);
    const N = docs.length;

    const scored = docs.map(({ entry, toks }) => {
      let score = 0;
      for (const term of q) {
        const tf = toks.filter((t) => t === term).length;
        if (tf === 0) continue;
        const n = df.get(term) ?? 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += idf * ((tf * 2.2) / (tf + 1.2 * (1 - 0.75 + 0.75 * (toks.length / avgdl))));
      }
      return { entry, score };
    });

    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => this.hit(s.entry, s.score));
  }

  private hit(entry: ToolEntry, score: number): DiscoveryHit {
    return { id: entry.id, description: entry.description ?? '', score: Number(score.toFixed(4)), effect: entry.effect };
  }
}
