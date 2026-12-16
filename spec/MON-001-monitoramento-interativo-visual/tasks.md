# Tasks — MON-001

Cada tarefa e uma fatia vertical, com prova (teste/check) que **falha antes** e passa depois.
Tudo no repo `ai-harness` (Fases 1-2); o palco visual (Fase 3) reusa `@vue-flow`, sem dep nova no harness.
Antes de codar, ler `.harness/memory/LESSONS.md`.

## Fase 1 — Harness nao-bloqueante (evento + SSE)

- [x] **T-1 · Contrato `AgentEvent` + `EventBus`** (CA-1) — `src/core/AgentEvent.ts` (novo):
  tipo `AgentEvent`, `AgentPhase`, `EventBus` (`EventEmitter` do Node) e `writeEventLine` (append
  em `.harness/logs/events.jsonl`). Teste (`node:test`/vitest): `emit` grava a linha e chama listener.
- [x] **T-2 · Emitir no `Orchestrator`** (CA-1, CA-6) — `src/engine/Orchestrator.ts`:
  no `run()` emitir `agent.started`/`agent.iteration`/`agent.finished` (ou `error`); nos
  `runOne()` de `runFanOut`/`runSpecialists` emitir com `agentId` (`persona@trace.squad`) e
  `parentId`. Aditivo: `RunResult` nao muda.
  Testes (vermelho primeiro): fan-out de 2 especialistas gera eventos com `parentId` correto;
  falha de um especialista gera `phase=error` com motivo; caminho sem fan-out gera
  `parentId=null`. `scripts/check-fanout-orchestrator.mjs` e `check-orchestrator-fanout.mjs` verdes.
- [x] **T-3 · Campos opcionais no trace** (CA-1) — `src/core/ExecutionRecord.ts`: adicionar
  `agentId`, `parentId`, `phase` (`optional`) em `ExecutionTraceEntrySchema`. Compat: `tasks/*.json`
  antigos continuam validando.
- [x] **T-4 · SSE no dashboard** (CA-2, CA-3, CA-8) — `src/cli/dashboard-server.ts`:
  `GET /events` (`text/event-stream`, assina o `EventBus`/tail do `events.jsonl`) e
  `GET /api/events?since=<n>` (replay). Manter `/api/traces` e `/api/tests` intactos.
  Teste: conexao recebe `data:` ao emitir; cliente re-tenta quando a conexao cai.
- [x] **T-5 · Janela de atribuicao** (CA-4) — `src/cli/audit-commands.ts` (e `AuditFanOut.ts`,
  que ja tem `appendAuditWindow`): gravar `{etapa, persona, inicio, fim}` tambem nas demais etapas.
  Teste: depois de uma etapa, `ai ops cost --kiro --json` deixa de cair tudo em `nao-atribuido`.
- [x] **T-6 · Fechamento da Fase 1** — `npm run build && npm run typecheck && npm run check`
  verdes; `scripts/check-audit-usage.mjs` verde; nenhum custo de credito.

## Fase 2 — Contrato validado + cruzamento com o Kiro

- [x] **T-7 · `check-agent-event.mjs`** (CA-1..CA-8) — `scripts/check-agent-event.mjs` (novo,
  no padrao `check-*.mjs`, com asserts + mutacao) e `package.json` (`check:agent-event` no `check`).
  Valida schema do `AgentEvent`, a emissao no fan-out, o SSE e a degradacao.
- [x] **T-8 · Cruzar com sessoes do Kiro** (CA-1) — `src/core/KiroUsage.ts`/`AgentEvent.ts`:
  correlacionar `kiroSession` + `parent_session_id` (95 sessoes no disco) para desenhar subagentes
  reais como nos filhos.
- [x] **T-9 · Teste com provider fake** (CA-1, CA-6) — no molde de `scripts/bench-fanout.mjs`
  (0 credito): fan-out de 4 especialistas gera a arvore de eventos esperada.

## Fase 3 — Interface visual + HUD (no `dashboard-server`, sem dep nova)

> Entregue em `GET /campus` (HTML/CSS/JS estático servido pelo `dashboard-server.ts`), não em
> `@vue-flow` — ver `design.md` §8. `@vue-flow` (do `sin.frontend`) fica como evolução opcional,
> sem mudar o contrato de eventos.

- [x] **T-10 · SSE com fallback** — `EventSource('/events')` + degradação para polling de
  `/api/traces` quando o SSE cai (na página `/campus`).
- [x] **T-11 · Palco** — salas = squads (`spec,plan,code,qa,audit`), nó = especialista
  (`aria-label`, persona, modelo, badge de `phase`), no `/campus`.
- [x] **T-12 · Handoff** — `↪ from → to` (com motivo) e `✗ error` no nó.
- [x] **T-13 · HUD** — agentes ativos, squads, crédito (eventos), eventos recebidos + feed
  (o custo real por etapa/persona segue em `ai ops cost --kiro --json`).
- [x] **T-14 · Acessibilidade** (CA-7) — `aria-label` por nó; `prefers-reduced-motion` desliga
  `transition`; contraste pelo pixel inspector do IN.
- [x] **T-15 · e2e do fan-out** (CA-5) — no `check-agent-event.mjs` (nível de contrato): fan-out
  de 4 especialistas gera contrato completo, squad `audit`, 1 primário (parentId null) + 4
  filhos apontando o primário, `phase=done` nos filhos.

## Ordem e dependencias

`T-1 -> T-2 -> T-4`; `T-3` e `T-5` em paralelo a `T-2`; `T-6` fecha a Fase 1.
`T-7 -> T-9`; `T-8` depois de `T-4`. A Fase 3 so comeca depois de `T-4` (SSE) e `T-7`.

## Fora da implementacao (auditoria)

Rodar `npm run check` (unit + regressao) e o e2e do palco; troca de tema claro/escuro e
`prefers-reduced-motion`; conferir que `ai ops cost --kiro` melhorou a atribuicao.
