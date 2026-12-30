/**
 * PHASE-02 U2 — `ToolRouter`: resolve o nome da chamada para uma entrada do
 * catálogo. O modelo pode escrever `srv.tool`, `srv__tool` ou só `tool`; a
 * resolução NUNCA cai no primeiro servidor (AUD-008) e, quando ambígua ou
 * inexistente, devolve `unknown_tool` com os candidatos (T-02/T-03).
 */
import type { ToolEntry } from './types.js';
import type { ToolRegistry } from './ToolRegistry.js';

export type RouteResult =
  | { ok: true; entry: ToolEntry }
  | { ok: false; error: 'unknown_tool'; reason: string; candidates: string[] };

export class ToolRouter {
  constructor(private readonly registry: ToolRegistry) {}

  /** Resolve `call.name` para o `ToolEntry`; sem correspondência → `unknown_tool`. */
  resolve(name: string): RouteResult {
    const limpo = name.trim();

    // 1. id canônico exato (`srv.tool` ou `harness.tool`)
    const exato = this.registry.get(limpo);
    if (exato) return { ok: true, entry: exato };

    // 2. forma `srv__tool` → tenta o id canônico equivalente
    if (limpo.includes('__')) {
      const [srv, ...resto] = limpo.split('__');
      const direto = this.registry.get(`${srv}.${resto.join('__')}`);
      if (direto) return { ok: true, entry: direto };
    }

    // 3. nome sem servidor: só resolve se houver EXATAMENTE um candidato
    const bare = limpo.includes('.') ? limpo.split('.').pop() ?? limpo : limpo;
    const candidatos = this.registry
      .all()
      .filter((e) => e.id === limpo || e.id.split('.').pop() === bare || e.id === `srv.${limpo}`)
      .map((e) => e.id);
    if (candidatos.length === 1) {
      const unico = this.registry.get(candidatos[0]!);
      if (unico) return { ok: true, entry: unico };
    }

    const reason =
      candidatos.length > 1
        ? `"${limpo}" é ambíguo: ${candidatos.join(', ')}`
        : `"${limpo}" não existe no catálogo`;
    return { ok: false, error: 'unknown_tool', reason, candidates: candidatos };
  }
}
