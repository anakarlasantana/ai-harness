/**
 * PHASE-02 U5 — `NativeAdapter`: ferramentas executadas em processo pelo próprio
 * harness (ex.: `harness.repo_map`, `harness.tools_search`). Não sobe servidor.
 */
export type NativeHandler = (args: Record<string, unknown>) => Promise<unknown>;

export class NativeAdapter {
  private readonly handlers = new Map<string, NativeHandler>();

  register(id: string, handler: NativeHandler): void {
    this.handlers.set(id, handler);
  }

  has(id: string): boolean {
    return this.handlers.has(id);
  }

  async call(id: string, args: Record<string, unknown>): Promise<unknown> {
    const h = this.handlers.get(id);
    if (!h) throw new Error(`ferramenta nativa "${id}" não registrada`);
    return h(args);
  }
}
