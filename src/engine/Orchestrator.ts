import { createHash } from 'node:crypto';
import { log } from '../core/logger.js';
import { agentIdOf, type AgentEvent, type EventBus } from '../core/AgentEvent.js';
import type { ExecutionTraceEntry, ExecutionRecord } from '../core/ExecutionRecord.js';
import { ExecutionMemory } from '../memory/ExecutionMemory.js';
import { McpManager } from '../mcp/McpManager.js';
import type { McpRegistry } from '../mcp/McpRegistry.js';
import type {
  ChatMessage,
  LLMProvider,
  ProviderResponse,
  ToolDefinition,
} from '../providers/LLMProvider.js';
import type { StageName } from '../context/stages.js';
import type { ToolExecutor } from '../tools/ToolExecutor.js';
import { buildCompatExecutor } from '../tools/ToolRuntimeCompat.js';
import { compactHistory } from '../agents/HistoryCompactor.js';
import { invokeMcp } from '../tools/adapters/CallMcp.js';
import { emptyGrant } from '../tools/types.js';

/**
 * ReAct orchestrator (Reasoning + Acting).
 *
 * Unifies the LLM provider with the dynamic tools of the app's local MCP
 * servers, in a bounded autonomous loop:
 *
 *   spawnAll(servers) -> tools = listTools()
 *   loop (<= maxIterations):
 *     resp = provider.completion(messages, tools)
 *     if text         -> success, persist, return
 *     for each toolCall:
 *        try   exec on owning MCP server -> append role:'tool' msg
 *        catch append role:'tool' with error -> model can adapt next turn
 *   finally killAll(servers)  (zombie-free)
 *
 * Every iteration is persisted to the task's `executionTrace` (dashboard).
 */
export interface RunOptions {
  provider: LLMProvider;
  systemPrompt: string;
  userTask: string;
  persona: string;
  stage: StageName;
  taskMemory: ExecutionMemory;
  task: ExecutionRecord;
  mcp: McpManager;
  registry: McpRegistry;
  maxIterations?: number;
  enableTools?: boolean;
  /** Model for this stage/persona (resolved by caller from local config). */
  model?: string;
  /**
   * Reserve models tried (in order) when the primary model fails with a
   * credential-agnostic error (unknown model, exhausted quota). Configured via
   * `HARNESS_MODEL_FALLBACKS`. Keeps a task alive instead of aborting on the
   * first provider hiccup (see the 'envok' incident).
   */
  modelFallbacks?: string[];
  /** Sampling overrides for this stage (inclui `effort`, o vetor de custo). */
  tuning?: { maxTokens?: number; temperature?: number; effort?: string };
  /** Whitelist of MCP tool names for this stage (undefined = all). */
  mcpTools?: string[];
  /** MON-001: bus de eventos do monitor interativo (opcional — 0 crédito). */
  events?: EventBus;
  /** MON-001: taskId/demanda para o `traceId` do evento (default: task.id). */
  traceId?: string;
  /** MON-001: agente pai (null = orquestrador; especialista = id do primário). */
  parentId?: string | null;
  /** PHASE-01A U7: trilha de auditoria injetada (appendAudit) — opcional. */
  audit?: (entry: { at: string; event: string; [k: string]: unknown }) => void;
  /** PHASE-02 U7: executor único da chamada de ferramenta (ToolExecutor).
   *  Com ele, `executeOne` passa pelo caminho único (permissão → args → adaptador
   *  → envelope → auditoria). Sem ele, mantém o caminho compatível (McpManager).
   *  A concessão vem de `grant`; sem `grant`, a whitelist `mcpTools` vira `allow`. */
  toolExecutor?: ToolExecutor;
  grant?: import('../tools/types.js').ToolGrant;
  /** PHASE-02 U7: liga o caminho único (ToolExecutor) quando `toolExecutor` não
   *  foi injetado — o executor é construído do McpManager/registry/mcpTools.
   *  Sem a flag (default), mantém o caminho compatível. */
  toolRuntime?: boolean;
  /** PHASE-06 U8: teto de chars do histórico (compaction antes de cada chamada).
   *  Sem o campo, não comprime (compatível). */
  historyMaxChars?: number;
  /** PHASE-06 U7: array mutável do catálogo (para expandir a ferramenta chamada). */
  toolsRef?: ToolDefinition[];
  /** PHASE-06 U7: descoberta sob demanda — o modelo recebe o ÍNDICE (+ tools.search)
   *  em vez do catálogo completo; o esquema expande quando a ferramenta é chamada. */
  toolSearch?: boolean;
}

export interface RunResult {
  finalText: string;
  iterations: number;
  toolCallsExecuted: number;
  hitIterationCap: boolean;
  filesTouched: string[];
}

export interface SpecialistSpec {
  persona: string;
  systemPrompt: string;
  /** Modelo próprio do especialista (ausente = herda o do primário). */
  model?: string;
  /** Especialista pode usar MCP/tools (default false: texto e barato). */
  enableTools?: boolean;
}

/** Teto de concorrência do fan-out (env `HARNESS_FANOUT_MAX`, default 3). */
export function fanOutLimit(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.HARNESS_FANOUT_MAX ?? '');
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 3;
}

export class Orchestrator {
  async run(opts: RunOptions): Promise<RunResult> {
    const maxIterations = opts.maxIterations ?? 8;
    const enableTools = opts.enableTools ?? true;
    const startedAt = Date.now();
    this.emitAgent(opts, { phase: 'thinking' });

    let tools: ToolDefinition[] = [];
    let messagesIndice: string | null = null;
    if (enableTools) {
      tools = await opts.mcp.start();
      // Apply the stage's MCP tool whitelist (if provided).
      if (opts.mcpTools && opts.mcpTools.length > 0) {
        const allowed = new Set(opts.mcpTools.map((t) => t.replace('.', '__')));
        tools = tools.filter(
          (t) =>
            allowed.has(`${t.server}__${t.name}`) ||
            opts.mcpTools!.includes(`${t.server}.${t.name}`) ||
            opts.mcpTools!.includes(t.name),
        );
      }
      // PHASE-02 U7: `toolRuntime` liga o caminho único — o executor é
      // construído DEPOIS do start (o catálogo vem de `mcp.getTools()`).
      if (opts.toolRuntime && !opts.toolExecutor) {
        opts = { ...opts, toolExecutor: buildCompatExecutor({ mcp: opts.mcp, registry: opts.registry, mcpTools: opts.mcpTools, audit: opts.audit as ((e: Record<string, unknown>) => void) | undefined }) };
      }
      // PHASE-02 U7 (critério 6): com o ToolExecutor, o catálogo é o MESMO
      // filtrado pela concessão (`catalogFor`) para qualquer provedor.
      const execTool = opts.toolExecutor;
      if (execTool) {
        const grant = opts.grant ?? { allow: opts.mcpTools && opts.mcpTools.length > 0 ? opts.mcpTools : ['*'], effects: ['read', 'interact', 'write-local', 'write-remote', 'exec'], scopesRequired: {} };
        if (opts.toolSearch) {
          opts = { ...opts, toolsRef: tools };
          // PHASE-06 U7 (OPT-01): o modelo recebe só o ÍNDICE (nome + descrição
          // curta) e a ferramenta `tools_search`; o esquema completo entra quando
          // ele chama a ferramenta (expand). Catálogo completo fica de fora.
          const idx = execTool.indexFor(grant);
          const searchTool: ToolDefinition = {
            name: 'tools_search', server: 'harness',
            description: 'Busca ferramentas por descrição (índice). Devolve nome/descrição; use a ferramenta para obter o esquema.',
            inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          };
          tools = [searchTool];
          const indiceTexto = idx.map((e) => `${e.server}.${e.name} — ${e.description}`).join('\n');
          messagesIndice = `Ferramentas disponíveis (índice; use tools_search antes de chamar):\n${indiceTexto}`;
        } else {
          tools = execTool.catalogFor(grant);
        }
      }
      log.debug(
        `Orchestrator: ${tools.length} ferramenta(s) MCP disponível(is)` +
          (opts.mcpTools ? ` (whitelist ${opts.mcpTools.length})` : '') +
          '.',
      );
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: opts.systemPrompt },
      ...(messagesIndice ? [{ role: 'system' as const, content: messagesIndice }] : []),
      { role: 'user', content: opts.userTask },
    ];

    let toolCallsExecuted = 0;

    // Models to try, primary first. On a model-level failure we move down the
    // list instead of killing the task; transport retries already happened
    // inside the provider.
    const modelChain = [opts.model, ...(opts.modelFallbacks ?? [])].filter(
      (m, i, arr): m is string => typeof m === 'string' && m.length > 0 && arr.indexOf(m) === i,
    );
    let chainIndex = 0;

    try {
      for (let i = 1; i <= maxIterations; i++) {
        await this.trace(opts, {
          timestamp: new Date().toISOString(),
          activePersona: opts.persona,
          status: 'thinking',
          thought: `Iteração ${i}/${maxIterations}: raciocinando...`,
          model: modelChain[chainIndex] ?? opts.model,
        });

        // PHASE-06 U8: compacta o histórico antes da chamada (se o teto foi dado).
        let mensagensParaProvedor = messages;
        if (opts.historyMaxChars && opts.historyMaxChars > 0) {
          mensagensParaProvedor = compactHistory(messages, { maxChars: opts.historyMaxChars, keepRecent: 2 }).messages;
        }

        let resp: ProviderResponse;
        try {
          resp = await opts.provider.completion(mensagensParaProvedor, {
            tools,
            model: modelChain[chainIndex] ?? opts.model,
            ...opts.tuning,
          });
        } catch (err) {
          const msg = (err as Error).message;

          // Model-level failure with a reserve available -> switch and retry
          // the same iteration instead of aborting the whole task.
          const next = chainIndex + 1;
          if (isModelLevelFailure(msg) && next < modelChain.length) {
            const from = modelChain[chainIndex];
            const to = modelChain[next];
            chainIndex = next;
            await this.trace(opts, {
              timestamp: new Date().toISOString(),
              activePersona: opts.persona,
              status: 'error',
              thought: `Modelo "${from}" falhou (${msg.slice(0, 160)}); alternando para "${to}".`,
              model: to,
            });
            log.warn(`Orchestrator: modelo "${from}" falhou; usando reserva "${to}".`);
            i--; // do not consume an iteration for the switch
            continue;
          }

          await this.trace(opts, {
            timestamp: new Date().toISOString(),
            activePersona: opts.persona,
            status: 'error',
            thought: `Falha do provedor: ${msg}`,
          });
          this.emitAgent(opts, { phase: 'error', ok: false, error: msg, durationMs: Date.now() - startedAt });
          return {
            finalText: `Falha do provedor na iteração ${i}: ${msg}`,
            iterations: i,
            toolCallsExecuted,
            hitIterationCap: false,
            filesTouched: [],
          };
        }

        if (resp.type === 'text' || !resp.toolCalls || resp.toolCalls.length === 0) {
          const text = resp.text ?? '';
          await this.trace(opts, {
            timestamp: new Date().toISOString(),
            activePersona: opts.persona,
            status: 'success',
            thought: 'Resposta final produzida.',
          });
          this.emitAgent(opts, { phase: 'done', ok: true, durationMs: Date.now() - startedAt });
          return {
            finalText: text,
            iterations: i,
            toolCallsExecuted,
            hitIterationCap: false,
            filesTouched: [],
          };
        }

        // Record the assistant turn WITH its tool calls. `executeOne` then pushes
        // the matching `role:'tool'` results; without this anchor DeepSeek rejects
        // the next request with HTTP 400 (Groq silently tolerated it).
        messages.push({
          role: 'assistant',
          content: resp.text ?? '',
          toolCalls: resp.toolCalls.map((c) => ({
            id: c.id,
            name: c.name,
            arguments: JSON.stringify(c.arguments),
          })),
        });

        for (const call of resp.toolCalls) {
          await this.executeOne(opts, messages, call, () => {
            toolCallsExecuted++;
          });
        }
      }

      await this.trace(opts, {
        timestamp: new Date().toISOString(),
        activePersona: opts.persona,
        status: 'error',
        thought: `Teto de ${maxIterations} iterações atingido sem resposta final.`,
      });
      this.emitAgent(opts, { phase: 'error', ok: false, error: 'iteration cap', durationMs: Date.now() - startedAt });
      return {
        finalText: `⚠ Teto de ${maxIterations} iterações atingido sem resposta final.`,
        iterations: maxIterations,
        toolCallsExecuted,
        hitIterationCap: true,
        filesTouched: [],
      };
    } finally {
      if (enableTools) await opts.mcp.killAll();
    }
  }

  private async executeOne(
    opts: RunOptions,
    messages: ChatMessage[],
    call: { id: string; name: string; arguments: Record<string, unknown> },
    onSuccess: () => void,
  ): Promise<void> {
    const resolvedServer = opts.registry.resolveServerForTool(call.name);
    const serverName = resolvedServer ?? call.name;
    const bareName = call.name.includes('.')
      ? call.name.split('.').slice(1).join('.')
      : call.name.includes('__')
        ? call.name.split('__').slice(1).join('__')
        : call.name;

    let toolContent: string;
    let ok = true;

    // Barreira de aprovacao: `autoApprove` do .harness/context.json deixa de ser
    // decorativo. Tools destrutivas (git_reset, git_clean, write_file...) so
    // executam quando listadas explicitamente. O modelo recebe o motivo como
    // resultado e pode escolher outro caminho.
    // MON-003: a fase do agente no escritorio 3D acompanha a natureza da tool.
    // Leitura (`read`, `grep`, `glob`, `search`...) -> 'reading'; o resto -> 'writing'.
    const toolPhase: 'reading' | 'writing' = /^(read|grep|glob|search|list|find|get|fetch|view|ls|cat)/i.test(bareName)
      ? 'reading'
      : 'writing';
    this.emitAgent(opts, { phase: toolPhase, tool: call.name });

    // PHASE-02 U7: com `toolExecutor`, a chamada passa pelo caminho ÚNICO
    // (rota → permissão → args → adaptador → normalização → envelope → audit).
    // Sem ele, mantém o caminho compatível (McpManager + isToolApproved).
    if (opts.toolExecutor) {
      const grant = opts.grant ?? { allow: opts.mcpTools && opts.mcpTools.length > 0 ? opts.mcpTools : ['*'], effects: ['read', 'interact', 'write-local', 'write-remote', 'exec'], scopesRequired: {} };
      // PHASE-06 U7 (OPT-01): com `toolSearch`, `tools_search` devolve só o
      // índice; a chamada a uma ferramenta real a EXPANDE no catálogo.
      if (opts.toolSearch) {
        if (bareName === 'tools_search') {
          const q = String((call.arguments as { query?: string }).query ?? '').toLowerCase();
          const hits = opts.toolExecutor.indexFor(grant).filter((e) => `${e.name} ${e.description}`.toLowerCase().includes(q));
          const content = JSON.stringify(hits.map((e) => `${e.server}.${e.name} — ${e.description}`));
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content });
          return;
        }
        const ideal = opts.toolExecutor.catalogFor(grant).find((t) => `${t.server}.${t.name}` === call.name || t.name === bareName);
        if (ideal && opts.toolsRef && !opts.toolsRef.some((t) => t.name === ideal.name)) opts.toolsRef.push(ideal);
      }
      const ctx = {
        traceId: opts.traceId ?? opts.task.id,
        taskId: opts.task.id,
        agentId: opts.persona,
        parentId: opts.parentId ?? null,
        stage: opts.stage,
        grant,
        signal: new AbortController().signal,
      };
      const outcome = await opts.toolExecutor.execute(call, ctx);
      if (outcome.ok) {
        ok = true;
        toolContent = outcome.content;
        onSuccess();
      } else {
        ok = false;
        toolContent = `TOOL_BLOCKED: ${outcome.error}: ${outcome.reason}`;
        log.warn(`Orchestrator: ${call.name} bloqueada — ${outcome.error}: ${outcome.reason}.`);
      }
    } else {
      // PHASE-01A U3 (D5, AUD-008): nome sem servidor correspondente → `unknown_tool`
      // (nega antes de qualquer approvals; o resolveServerForTool não cai no 1º servidor).
      const approval = resolvedServer === undefined
        ? { approved: false, reason: `unknown_tool: "${call.name}" não resolve para um servidor existente (${'unknown_tool'})` }
        : opts.registry.isToolApproved(serverName, bareName);
      if (!approval.approved) {
        ok = false;
        toolContent = `TOOL_BLOCKED: ${approval.reason}. Use outra ferramenta ou peca aprovacao ao usuario.`;
        log.warn(`Orchestrator: ${call.name} bloqueada — ${approval.reason}.`);
      } else {
        try {
          const result = await invokeMcp(opts.mcp, serverName, bareName, call.arguments);
          toolContent = JSON.stringify(result);
          onSuccess();
        } catch (err) {
          ok = false;
          toolContent = `TOOL_ERROR: ${(err as Error).message}`;
        }
      }
    }

    messages.push({
      role: 'tool',
      toolCallId: call.id,
      name: call.name,
      content: toolContent,
    });

    // PHASE-01A U7 (AUD-013/014): trilha de auditoria da chamada de ferramenta
    // (toolId, hash dos argumentos, decisão, tamanho do resultado). Tolerante:
    // falha de auditoria nunca derruba a execução.
    try {
      opts.audit?.({
        at: new Date().toISOString(),
        event: ok ? 'tool_executed' : 'tool_denied',
        toolId: call.id,
        tool: call.name,
        server: serverName,
        decision: ok ? 'allow' : 'deny',
        argsHash: hashArgs(call.arguments),
        resultSize: toolContent.length,
        persona: opts.persona,
      });
    } catch {
      // observabilidade nunca derruba
    }

    await this.trace(opts, {
      timestamp: new Date().toISOString(),
      activePersona: opts.persona,
      status: ok ? 'tool_executed' : 'error',
      toolCalled: call.name,
      thought: ok
        ? `Ferramenta ${call.name} executada.`
        : `Ferramenta ${call.name} falhou; erro devolvido ao modelo.`,
    });
  }

  private async trace(opts: RunOptions, entry: ExecutionTraceEntry): Promise<void> {
    try {
      await opts.taskMemory.appendTrace(opts.task.id, entry);
    } catch (err) {
      log.warn(`Orchestrator: falha ao gravar trace: ${(err as Error).message}`);
    }
  }

  /**
   * MON-001: emite um `AgentEvent` no bus (quando há `opts.events`).
   *
   * Aditivo e tolerante: sem `events`, é no-op; erro de observer nunca derruba
   * a execução. `agentId` = `persona@trace.squad`; `parentId` vem do chamador
   * (fan-out) ou é `null` (orquestrador).
   */
  private emitAgent(
    opts: RunOptions,
    partial: Pick<AgentEvent, 'phase'> & { parentId?: string | null; durationMs?: number; ok?: boolean; error?: string; tool?: string },
  ): void {
    if (!opts.events) return;
    const traceId = opts.traceId ?? opts.task.id;
    const parentId = partial.parentId ?? opts.parentId ?? null;
    const agentId = agentIdOf(opts.persona, traceId, opts.stage);
    const event: AgentEvent = {
      v: 1,
      traceId,
      agentId,
      parentId,
      squad: opts.stage,
      persona: opts.persona,
      phase: partial.phase,
      at: new Date().toISOString(),
      // MON-003: posicao no escritorio 3D (sala = squad, mesa = persona).
      location: { room: opts.stage, desk: opts.persona },
      ...(opts.model ? { model: opts.model } : {}),
      // MON-007: provedor do evento; provider de simulação vira `simulated` na classificação.
      ...(opts.provider?.name ? { provider: opts.provider.name } : {}),
      ...(partial.tool ? { tool: partial.tool } : {}),
      ...(partial.durationMs !== undefined ? { durationMs: partial.durationMs } : {}),
      ...(partial.ok !== undefined ? { ok: partial.ok } : {}),
      ...(partial.error ? { error: partial.error } : {}),
      // MON-003: especialista de fan-out -> feixe animado pai -> filho no escritorio.
      ...(parentId ? { handoff: { from: parentId, to: agentId, reason: 'fan-out' } } : {}),
    };
    try {
      opts.events.emitAgent(event);
    } catch {
      // observabilidade nunca derruba a execução
    }
  }

  /**
   * Fan-out: run the primary agent plus optional specialists and fuse the
   * results. `specialists` run in parallel by default (fast) or sequentially
   * when `sequential` is true (cheaper on tokens/credits).
   */
  async runFanOut(
    opts: RunOptions,
    specialists: SpecialistSpec[] = [],
    sequential = false,
  ): Promise<RunResult> {
    if (specialists.length === 0) return this.run(opts);

    // MON-003: o primário delega e espera (waypoint 'waiting' no escritório 3D)
    // antes de o próprio `run()` sobrescrever com 'thinking'.
    this.emitAgent(opts, { phase: 'waiting' });

    // Cada especialista usa o PRÓPRIO modelo (agents.byStage.<etapa>.specialists[]),
    // não herda cegamente o do primário (antes: `{...opts}` → 3x o mais caro).
    const runOne = (spec: SpecialistSpec): Promise<RunResult> => {
      const especialista = {
        ...opts,
        persona: spec.persona,
        systemPrompt: spec.systemPrompt,
        stage: opts.stage,
        model: spec.model ?? opts.model,
        enableTools: spec.enableTools === true,
        // MON-001: o especialista aponta para o primário (pai) no palco.
        parentId: agentIdOf(opts.persona, opts.traceId ?? opts.task.id, opts.stage),
      };
      // MCP isolado: o `run()` faz `start()` e `finally killAll()` no manager; com
      // tools em paralelo no mesmo manager, um espec. mataria o server do outro.
      return this.run(
        especialista.enableTools
          ? { ...especialista, mcp: new McpManager(opts.registry) }
          : especialista,
      );
    };

    const teto = fanOutLimit();
    const limitar = async <T>(items: T[], fn: (t: T) => Promise<RunResult>): Promise<RunResult[]> => {
      const out: RunResult[] = new Array(items.length);
      let idx = 0;
      const worker = async (): Promise<void> => {
        while (idx < items.length) {
          const i = idx++;
          out[i] = await fn(items[i] as T);
        }
      };
      await Promise.all(Array.from({ length: Math.min(teto, items.length) }, () => worker()));
      return out;
    };

    // Falha de um especialista NÃO derruba os outros (CA-5 da AUD-001): um erro
    // (timeout, credencial, modelo) vira um relatório com o motivo.
    const limitarIsolado = async (): Promise<RunResult[]> => {
      const out: RunResult[] = new Array(specialists.length);
      let idx = 0;
      const worker = async (): Promise<void> => {
        while (idx < specialists.length) {
          const i = idx++;
          const spec = specialists[i] as SpecialistSpec;
          try {
            out[i] = await runOne(spec);
          } catch (err) {
            out[i] = {
              finalText: `Erro no especialista: ${(err as Error).message}`,
              iterations: 0,
              toolCallsExecuted: 0,
              hitIterationCap: false,
              filesTouched: [],
            };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(teto, specialists.length) }, () => worker()));
      return out;
    };

    let specResults: RunResult[] = [];
    let primary: RunResult;
    if (sequential) {
      for (const s of specialists) specResults.push(await runOne(s));
      primary = await this.run(opts);
    } else {
      // Primário JUNTO com os especialistas (antes rodava DEPOIS do fan-out).
      [primary, specResults] = await Promise.all([
        this.run(opts),
        limitarIsolado(),
      ]);
    }

    // Fuse: primary answer + specialist reports appended for a coherent verdict.
    const fused =
      primary.finalText +
      '\n\n--- Relatórios dos especialistas ---\n' +
      specResults
        .map((r, i) => `### ${specialists[i]?.persona ?? `especialista-${i + 1}`}\n${r.finalText}`)
        .join('\n\n');

    await this.trace(opts, {
      timestamp: new Date().toISOString(),
      activePersona: opts.persona,
      status: 'success',
      thought: `Fan-out concluído com ${specialists.length} especialista(s) ${sequential ? '(sequencial)' : '(paralelo)'}.`,
    });

    return {
      ...primary,
      finalText: fused,
      toolCallsExecuted:
        primary.toolCallsExecuted + specResults.reduce((a, r) => a + r.toolCallsExecuted, 0),
    };
  }

  /**
   * Roda SÓ os especialistas (sem o primário), um resultado por persona, com
   * falha isolada: o especialista que falha vira `{ erro }` e os outros seguem.
   * É o caminho do `ai verify audit --agentes` (AUD-001).
   */
  async runSpecialists(
    opts: RunOptions,
    specialists: SpecialistSpec[] = [],
    sequential = false,
  ): Promise<{ persona: string; model?: string; result?: RunResult; error?: string }[]> {
    const runOne = (spec: SpecialistSpec): Promise<RunResult> =>
      this.run({
        ...opts,
        persona: spec.persona,
        systemPrompt: spec.systemPrompt,
        stage: opts.stage,
        model: spec.model ?? opts.model,
        enableTools: spec.enableTools === true,
        // MON-001: o especialista aponta para o primário (pai) no palco.
        parentId: agentIdOf(opts.persona, opts.traceId ?? opts.task.id, opts.stage),
        ...(spec.enableTools === true ? { mcp: new McpManager(opts.registry) } : {}),
      });

    const um = async (spec: SpecialistSpec) => {
      try {
        return { persona: spec.persona, model: spec.model, result: await runOne(spec) };
      } catch (err) {
        return { persona: spec.persona, model: spec.model, error: (err as Error).message };
      }
    };

    if (sequential) {
      const out = [];
      for (const s of specialists) out.push(await um(s));
      return out;
    }

    const teto = fanOutLimit();
    const out: Awaited<ReturnType<typeof um>>[] = new Array(specialists.length);
    let idx = 0;
    const worker = async (): Promise<void> => {
      while (idx < specialists.length) {
        const i = idx++;
        out[i] = await um(specialists[i] as SpecialistSpec);
      }
    };
    await Promise.all(Array.from({ length: Math.min(teto, specialists.length) }, () => worker()));
    return out;
  }
}

/** Extract file paths mentioned in a model answer (best-effort). */
export function extractFilesFromText(text: string): string[] {
  const matches = text.match(
    /[\w./-]+\.(?:ts|tsx|js|jsx|json|go|py|java|kt|rs|md|yml|yaml|sql|css|html)/g,
  );
  return matches ? [...new Set(matches)] : [];
}

/**
 * True when a provider error is about the MODEL rather than the transport or the
 * task. Those are the only failures worth retrying with a different model.
 */
export function isModelLevelFailure(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('model_not_found') ||
    m.includes('no longer available') ||
    m.includes('decommissioned') ||
    m.includes('does not exist') ||
    m.includes('unknown model') ||
    m.includes('invalid model') ||
    m.includes('model not found') ||
    m.includes('[rate_limit]') ||
    m.includes('rate limit') ||
    m.includes('tokens per day') ||
    m.includes('quota')
  );
}

/** Hash determinístico dos argumentos de uma chamada de ferramenta (AUD-013). */
export function hashArgs(args: Record<string, unknown>): string {
  try {
    return createHash('sha256').update(JSON.stringify(args ?? {})).digest('hex').slice(0, 16);
  } catch {
    return 'unsupported';
  }
}

