/**
 * PHASE-02 U5 — `ToolExecutor`: o caminho ÚNICO da chamada de ferramenta.
 *
 * Ordem (spec 3.4): rotear (`ToolRouter`) → permissão (`ToolPermissionEngine`)
 * → validar argumentos (`ArgValidator`) → adaptador (MCP/CLI/HTTP/nativo) →
 * timeout → normalizar (`tool_error`/`invalid_result`) → cortar no teto com o
 * hash do original → envelope de dado não confiável (U6) → auditoria (U7).
 *
 * Nenhum adaptador é chamado antes da permissão passar: um `denied` nunca
 * toca o servidor.
 */
import { createHash } from 'node:crypto';
import type { ToolDefinition } from '../providers/LLMProvider.js';
import { validateArgs } from './ArgValidator.js';
import { ToolPermissionEngine, type PermissionContext } from './ToolPermissionEngine.js';
import { ToolRouter } from './ToolRouter.js';
import type { ToolContext, ToolEntry, ToolOutcome } from './types.js';
import type { ToolRegistry } from './ToolRegistry.js';

import { wrapData as trustWrap } from '../security/ContentTrust.js';

export interface ExecutorDeps {
  registry: ToolRegistry;
  permission: ToolPermissionEngine;
  /** Adaptador MCP/motor de chamada (injetado por quem constrói o executor). */
  mcp?: {
    invoke: (server: string, tool: string, args: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
  };
  /** Ferramenta nativa (in-process) por id. */
  native?: { call: (id: string, args: Record<string, unknown>) => Promise<unknown> };
  /** Envelope do dado não confiável (U6). Default: marcador simples. */
  wrapData?: (origin: string, content: string, sha: string) => string;
  /** Auditoria (U7): chamada por execução/negação. */
  audit?: (entry: Record<string, unknown>) => void;
}

export interface ExecuteOptions {
  /** Contexto de permissão: autorização/estado/approval assinada. */
  permission?: PermissionContext;
}

export class ToolExecutor {
  private readonly router: ToolRouter;

  constructor(private readonly deps: ExecutorDeps) {
    this.router = new ToolRouter(deps.registry);
  }

  async execute(
    call: { id: string; name: string; arguments: Record<string, unknown> },
    ctx: ToolContext,
    opts: ExecuteOptions = {},
  ): Promise<ToolOutcome> {
    const inicio = Date.now();
    const registrar = (ok: boolean, extra: Record<string, unknown>) => {
      try {
        this.deps.audit?.({
          at: new Date().toISOString(),
          event: ok ? 'tool_executed' : 'tool_denied',
          toolId: call.id,
          tool: call.name,
          agentId: ctx.agentId,
          stage: ctx.stage,
          durationMs: Date.now() - inicio,
          ...extra,
        });
      } catch {
        /* observabilidade nunca derruba */
      }
    };

    // 1. rotear
    const rota = this.router.resolve(call.name);
    if (!rota.ok) {
      registrar(false, { decision: 'deny', reason: rota.reason });
      return { ok: false, error: 'unknown_tool', reason: rota.reason };
    }
    const entry = rota.entry;

    // 2. permissão (antes de qualquer adaptador)
    const decisao = this.deps.permission.decide(entry, ctx.grant, opts.permission ?? {});
    if (!decisao.allowed) {
      registrar(false, { decision: 'deny', effect: entry.effect, reason: decisao.reason });
      return { ok: false, error: 'denied', reason: decisao.reason };
    }

    // 3. argumentos
    const argsOk = validateArgs(entry.schema, call.arguments, entry.argRules);
    if (!argsOk.ok) {
      registrar(false, { decision: 'deny', effect: entry.effect, reason: argsOk.reason });
      return { ok: false, error: 'invalid_args', reason: argsOk.reason };
    }

    // 4. adaptador + timeout (+1 retry SÓ se `idempotent` — T-06; uma escrita
    //    é chamada uma única vez)
    let bruto: unknown;
    let tentativa = 0;
    for (;;) {
      try {
        bruto = await this.callAdapter(entry, call.arguments, ctx);
        break;
      } catch (err) {
        const msg = (err as Error).message ?? String(err);
        const erro = /timeout|abort/i.test(msg) || (err as Error).name === 'AbortError' ? 'timeout' : /indispon|not active|não está|Connection closed|ECONNREFUSED|closed/i.test(msg) ? 'server_unavailable' : 'tool_error';
        const podeRepetir = entry.idempotent === true && tentativa === 0 && erro !== 'timeout';
        if (podeRepetir) {
          tentativa++;
          continue;
        }
        registrar(false, { decision: 'allow', effect: entry.effect, error: erro, reason: msg, attempts: tentativa + 1 });
        return { ok: false, error: erro, reason: msg };
      }
    }

    // 5. normalizar (isError → tool_error)
    if (bruto && typeof bruto === 'object' && (bruto as { isError?: boolean }).isError === true) {
      registrar(false, { decision: 'allow', effect: entry.effect, error: 'tool_error' });
      return { ok: false, error: 'tool_error', reason: 'a ferramenta respondeu isError:true' };
    }

    // T-07: o `outputSchema` declarado discorda do resultado → invalid_result
    if (entry.outputSchema !== undefined) {
      const val = validateArgs(entry.outputSchema, bruto as Record<string, unknown>);
      if (!val.ok) {
        registrar(false, { decision: 'allow', effect: entry.effect, error: 'invalid_result', reason: val.reason });
        return { ok: false, error: 'invalid_result', reason: val.reason };
      }
    }

    const texto = typeof bruto === 'string' ? bruto : JSON.stringify(bruto ?? null);
    const resultHash = createHash('sha256').update(texto).digest('hex');

    // 6. teto de resultado (corta com marcador, guarda o hash do original)
    let conteudo = texto;
    let truncated = false;
    if (Buffer.byteLength(conteudo) > entry.maxResultBytes) {
      truncated = true;
      conteudo = Buffer.from(conteudo).subarray(0, entry.maxResultBytes).toString('utf8') + `\n<<<TRUNCADO ${entry.maxResultBytes} bytes de ${Buffer.byteLength(texto)}>>>`;
    }

    // 7. envelope de dado não confiável
    const wrap = this.deps.wrapData ?? trustWrap;
    const content = wrap(`tool:${entry.id}`, conteudo, resultHash);

    registrar(true, { decision: 'allow', effect: entry.effect, bytes: Buffer.byteLength(content), truncated });
    return { ok: true, content, bytes: Buffer.byteLength(content), truncated, resultHash };
  }

  private async callAdapter(entry: ToolEntry, args: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
    if (entry.source === 'native' || entry.id.startsWith('harness.')) {
      if (!this.deps.native) throw new Error('adaptador nativo não configurado');
      return this.deps.native.call(entry.id, args);
    }
    if (!this.deps.mcp) throw new Error('adaptador MCP não configurado');
    const server = entry.origin.server ?? entry.id.split('.')[0] ?? '';
    const bare = entry.id.includes('.') ? entry.id.split('.').slice(1).join('.') : entry.id;
    // O adaptador MCP gere o timeout (para descartar o cliente e não segurar
    // sockets numa chamada pendente — T-05). O signal do contexto é respeitado.
    if (ctx.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return this.deps.mcp.invoke(server, bare, args, entry.timeoutMs);
  }

  /**
   * PHASE-06 U7 (OPT-01) — índice compacto: nome + descrição curta, SEM o schema
   * completo. O modelo começa só com o índice e a ferramenta `tools.search`; o
   * esquema completo entra quando ele chama a ferramenta (expanded).
   */
  indexFor(grant: ToolContext['grant']): Array<{ name: string; server: string; description: string }> {
    return this.catalogFor(grant).map((t) => ({
      name: t.name,
      server: t.server,
      description: (t.description ?? '').split('\n')[0]!.slice(0, 120),
    }));
  }

  /** O esquema completo de um id (para a expansão sob demanda). */
  expand(id: string): ToolDefinition | undefined {
    let e = this.deps.registry.get(id) ?? this.deps.registry.get(id.includes('.') ? id : `harness.${id}`);
    if (!e && !id.includes('.')) {
      // nome sem servidor: resolve só se houver um único candidato (como o ToolRouter)
      const cands = this.deps.registry.all().filter((x) => x.id.split('.').pop() === id);
      if (cands.length === 1) e = cands[0];
    }
    if (!e) return undefined;
    return {
      name: e.id.includes('.') ? e.id.split('.').slice(1).join('.') : e.id,
      description: e.description ?? '',
      inputSchema: e.schema,
      server: e.origin.server ?? e.id.split('.')[0] ?? 'harness',
    };
  }

  /** Catálogo filtrado pela concessão — mesma lista para qualquer provedor (critério 6). */
  catalogFor(grant: ToolContext['grant']): ToolDefinition[] {
    return this.deps.registry
      .all()
      .filter((e) => ToolPermissionEngine.granted(grant, e.id))
      .filter((e) => grant.effects.includes(e.effect))
      .map((e) => ({
        name: e.id.includes('.') ? e.id.split('.').slice(1).join('.') : e.id,
        description: e.description ?? '',
        inputSchema: e.schema,
        server: e.origin.server ?? e.id.split('.')[0] ?? 'harness',
      }));
  }
}
