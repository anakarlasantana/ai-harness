import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

/**
 * AgentEvent — o contrato de telemetria do monitoramento interativo (MON-001).
 *
 * POR QUE EXISTE: o `executionTrace` do `ExecutionRecord` grava por iteração
 * (`timestamp`, `activePersona`, `status`, `toolCalled`, `thought`, `model`) —
 * sem identidade de agente, sem pai/filho e sem "fase". Para o campus vivo
 * (salas = squads, nós = especialistas, handoff pai->filho) o palco precisa de
 * um evento com `agentId`, `parentId`, `squad`, `persona` e `phase`.
 *
 * ADITIVO: nada aqui altera `RunResult`, o `executionTrace` existente nem os
 * checks do harness. Custo de crédito: zero (é só emitir e escrever JSON).
 *
 * SSOT: cada evento é espelhado em `.harness/logs/events.jsonl` (append) para
 * replay; o SSE do `dashboard-server` lê do mesmo canal.
 */

/** Fase do agente no palco — mapeia 1:1 para a posição/estado visual. */
export type AgentPhase =
  | 'idle'
  | 'thinking'
  | 'reading'
  | 'writing'
  | 'testing'
  | 'reviewing'
  | 'reporting'
  | 'waiting'
  | 'done'
  | 'error';

/** Métricas por agente (as chaves são as mesmas de `KiroUsage`). */
export interface AgentMetrics {
  credits?: number;
  tokensIn?: number;
  tokensOut?: number;
  cacheRead?: number;
  cacheWrite?: number;
  requests?: number;
}

/** Posição no palco (salas = squads; mesa = slot do especialista). */
export interface AgentLocation {
  room: string;
  desk: string;
}

/** Handoff: quem passou a bola para quem (feixe animado no edge). */
export interface AgentHandoff {
  from: string;
  to: string;
  reason: string;
}

/** Um evento de agente — o contrato versionado (`v: 1`). */
export interface AgentEvent {
  v: 1;
  /** taskId / demanda (ex.: '71356'). */
  traceId: string;
  /** ex.: 'code-reviewer@71356.audit'. */
  agentId: string;
  /** null = orquestrador; pai = 'developer@71356.qa'. */
  parentId: string | null;
  /** etapa: 'spec' | 'plan' | 'code' | 'qa' | 'audit' ... */
  squad: string;
  /** 'code-reviewer' | 'developer' | 'test-engineer' ... */
  persona: string;
  phase: AgentPhase;
  /** ISO. */
  at: string;
  durationMs?: number;
  model?: string;
  metrics?: AgentMetrics;
  location?: AgentLocation;
  handoff?: AgentHandoff;
  /** Caminho do artefato (laudo, resultado-ct.json...). */
  evidence?: string;
  ok?: boolean;
  error?: string;
  /** Cruza com ~/.kiro/sessions (`parent_session_id`). */
  kiroSession?: string;
}

/** Monta um `agentId` determinístico (persona@trace.squad). */
export function agentIdOf(persona: string, traceId: string, squad: string): string {
  return `${persona}@${traceId}.${squad}`;
}

/**
 * EventBus — `EventEmitter` do Node (sem dependência) que:
 *   - entrega o evento aos listeners (SSE vivo);
 *   - espelha cada evento em `.harness/logs/events.jsonl` (append).
 *
 * O escritor é opcional (`logPath`), para os testes não tocarem o disco.
 */
export class EventBus extends EventEmitter {
  private readonly logPath: string | null;

  constructor(logPath?: string | null) {
    super();
    this.logPath = logPath ?? null;
  }

  /** Emite o evento para os listeners e o persiste no JSONL (tolerante a I/O). */
  emitAgent(event: AgentEvent): void {
    this.emit('agent', event);
    if (this.logPath) writeEventLine(this.logPath, event);
  }
}

/** Append de uma linha JSON no arquivo de eventos (cria o diretório). */
export function writeEventLine(logPath: string, event: AgentEvent): void {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${JSON.stringify(event)}\n`, 'utf8');
  } catch {
    // Observabilidade nunca pode derrubar a execução do harness.
  }
}

/**
 * Lê o JSONL de eventos (replay). Tolerante: linha malformada é ignorada —
 * o SSE nunca quebra por causa de um arquivo truncado.
 */
export function readEventLines(logPath: string): AgentEvent[] {
  try {
    if (!fs.existsSync(logPath)) return [];
    const linhas = fs.readFileSync(logPath, 'utf8').split('\n');
    const eventos: AgentEvent[] = [];
    for (const linha of linhas) {
      if (!linha.trim()) continue;
      try {
        const e = JSON.parse(linha) as AgentEvent;
        if (e && typeof e === 'object' && typeof e.agentId === 'string') eventos.push(e);
      } catch {
        // linha corrompida: segue adiante
      }
    }
    return eventos;
  } catch {
    return [];
  }
}

/** Caminho padrão do JSONL para um diretório de workspace (`.harness/logs/events.jsonl`). */
export function defaultEventLogPath(root: string): string {
  return path.join(root, '.harness', 'logs', 'events.jsonl');
}
