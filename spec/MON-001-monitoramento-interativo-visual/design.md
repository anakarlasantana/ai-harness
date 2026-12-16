# Design — MON-001: monitoramento interativo visual do harness

**Fonte de verdade:** `requisito.md` (CAs). **Repo do ajuste:** `ai-harness` (Fases 1-2) e o
palco visual reusando `@vue-flow` (Fase 3). Sem dependencia nova no harness; sem migration.

## 0. Principio: estender, nao reescrever

| Parte | Situacao |
| :--- | :--- |
| `KiroUsage`, `ExecutionMemory`, `AuditAutonomous`, `STAGE_CONFIG`, `AgentAllocator` | **igual** — o dado ja existe |
| `Orchestrator.run()` e `runFanOut()/runSpecialists()` | **adaptado (aditivo)**: emite eventos; nao muda `RunResult` |
| `ExecutionRecord.executionTrace` (schema zod) | **adaptado**: campos opcionais `agentId`, `parentId`, `phase` |
| `dashboard-server.ts` | **adaptado**: `GET /events` (SSE) + `GET /api/events?since=` (replay); rotas atuais intactas |
| Gravacao de `windows.json` | **adaptado**: `appendAuditWindow` (ja existe) chamado tambem nas demais etapas |
| Palco visual (campus, salas, agentes) | **novo**, fora do harness (`@vue-flow` do `sin.frontend` ou mini-app Vue) |

## 1. Contrato de evento (`src/core/AgentEvent.ts`, novo)

```ts
export type AgentPhase =
  | 'idle' | 'thinking' | 'reading' | 'writing' | 'testing'
  | 'reviewing' | 'reporting' | 'waiting' | 'done' | 'error';

export interface AgentEvent {
  v: 1;
  traceId: string;          // taskId / demanda (ex.: '71356')
  agentId: string;          // ex.: 'code-reviewer@71356.audit'
  parentId: string | null;  // null = orquestrador; pai = 'developer@71356.qa'
  squad: string;            // etapa: 'spec' | 'plan' | 'code' | 'qa' | 'audit' ...
  persona: string;          // 'code-reviewer' | 'developer' | 'test-engineer' ...
  phase: AgentPhase;
  at: string;               // ISO
  durationMs?: number;
  model?: string;
  metrics?: { credits?: number; tokensIn?: number; tokensOut?: number;
              cacheRead?: number; cacheWrite?: number; requests?: number };
  location?: { room: string; desk: string };   // palco
  handoff?: { from: string; to: string; reason: string };
  evidence?: string;        // caminho do artefato (laudo, resultado-ct.json)
  ok?: boolean;
  error?: string;
  kiroSession?: string;     // cruza com ~/.kiro/sessions (parent_session_id)
}
```

`EventBus` = `EventEmitter` do Node (sem dep). `emit()` espelha cada evento em
`.harness/logs/events.jsonl` (append, rotacionavel) e alimenta o SSE.

## 2. Fluxo ponta a ponta

```
Orchestrator.run / runFanOut / runSpecialists
   └─ EventBus.emit(AgentEvent)  ──►  .harness/logs/events.jsonl  (SSOT / replay)
                                   └─►  dashboard-server GET /events (SSE, text/event-stream)
                                           └─►  front (@vue-flow)  ──►  HUD (cost --kiro --json + AutonomousSnapshot)
```

Entre processos: o `ai` CLI e o `dashboard-server` sao processos separados; o `events.jsonl`
e o canal comum (o server faz tail incremental e repassa por SSE). Se `dashboard` e execucao
rodarem no mesmo processo, o `EventBus` em memoria tambem serve.

## 3. Transporte: SSE (nao WebSocket)

- Monitor read-only e unidirecional; SSE e nativo no browser (`EventSource`) e no `node:http`
  (`res.writeHead(200, {'Content-Type': 'text/event-stream'})`).
- Ja e o padrao do produto (`sin.backend`: `@Sse('connect-events')`, `EventService` com Redis).
- Reconexao automatica do `EventSource`; `GET /api/events?since=<id>` cobre o replay do JSONL.

## 4. Camada visual (palco)

- **Salas = squads** (`spec`, `plan`, `code`, `qa`, `audit`...) desenhadas como zonas no fundo
  (SVG/CSS, estetica de campus moderno — sem pixel art).
- **Nos = especialistas** (`*Node.vue` no molde de `CourseCardNode.vue`): avatar, nome, persona,
  modelo, badge de `phase`, anel de progresso, custo. No = componente Vue (acessivel/testavel).
- **Movimento**: `phase` -> posicao (waypoints via `@vue-flow/pathfinding-edge` + transition CSS).
- **Handoffs**: feixe animado no edge pai->filho (`handoff.from -> to`).
- **Subagentes paralelos**: `parentId` agrupa (orquestrador no centro, especialistas em leque).
- **Degradacao**: sem SSE -> volta ao polling de `/api/traces`; >50 agentes -> fundo animado
  em `<canvas>` sem mudar o contrato.

## 5. HUD de valor (so leitura, 0 credito)

- Credito real por etapa/persona/modelo (`ai ops cost --kiro --json`), com selo
  `fonte: sessao-kiro` vs `estimativa` — nunca somar fontes diferentes.
- Tokens in/out/cache e requisicoes por agente; duracao/latencia (turno e fan-out).
- Veredito de auditoria (3 estados de `AuditAutonomous`), bugs abertos (`bugs.json`), pendencias.
- Taxa de `nao-atribuido` (hoje ~100%, meta: cair) e custo esperado x real (`CostReport`).

## 6. Riscos e mitigacao

| Risco | Mitigacao |
| :--- | :--- |
| Atribuicao ~100% `nao-atribuido` | Fase 1 grava `windows.json` em todas as etapas |
| `executionTrace` sequencial x fan-out paralelo | `AgentEvent` com `agentId`+`parentId`+`phase` (Fase 2) |
| `dashboard-server` so le `tasks/*.json` | `EventBus` + `events.jsonl` + SSE `GET /events` |
| Sessoes Kiro 864 MB / 695 .json | ler so `metering_usage`+`conversation_metadata` (ja e o que `KiroUsage` faz) |
| Front separado do `sin.frontend` | rota/mini-app isolado reusando `@vue-flow`; sem tocar o produto |

## 7. Arquivos

- `src/core/AgentEvent.ts` (novo) — tipo + `EventBus` + writer do JSONL.
- `src/engine/Orchestrator.ts` — emitir no `run()` e no `runOne()` de `runFanOut`/`runSpecialists`.
- `src/cli/dashboard-server.ts` — `GET /events` (SSE) + `GET /api/events?since=`.
- `src/core/ExecutionRecord.ts` — campos opcionais `agentId`, `parentId`, `phase`.
- `src/cli/audit-commands.ts` — gravar `windows.json` nas demais etapas (o `appendAuditWindow`
  de `src/audit/AuditFanOut.ts` ja existe).
- `scripts/check-agent-event.mjs` (novo, no padrao `check-*.mjs` + `package.json`).

## 8. Decisão de implementação (16/12/2026) — o que mudou na Fase 3

A Fase 3 foi entregue no **próprio `dashboard-server.ts`**, como página estática em
`GET /campus` (HTML + CSS + JS, **sem build e sem dependência**), consumindo `GET /events`
(SSE) com fallback para `/api/traces`, salas = squads, nó = especialista (`aria-label`,
`phase`, handoff, erro), HUD e `prefers-reduced-motion`. O harness não tem front-end e não
adiciona `@vue-flow` (que vive no `sin.frontend` do produto); assim o monitoramento fica
dependency-free, igual ao resto do harness.

**`@vue-flow` fica como evolução opcional** (o contrato de eventos é o mesmo) — trocar a
página estática por um app Vue não mexe em `AgentEvent`, `EventBus`, SSE nem no HUD. O
`design.md` §4 descreve o alvo visual; o entregável foi o equivalente estático, com o mesmo
contrato. Ajuste deliberado: `tasks.md` T-10..T-15 apontam para o que foi implementado
(`/campus` e `check-agent-event.mjs`, 41 asserts).

**MON-002 (16/12/2026):** a home do dashboard (`GET /`) passou a servir o campus; o HTML
antigo saiu e, com ele, `/api/tests` e `/api/traces/:id`. A fonte de dados (`/events`,
`/api/events`, `/api/traces`) ficou intacta.
