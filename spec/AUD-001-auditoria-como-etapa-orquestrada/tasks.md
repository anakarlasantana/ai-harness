# Tasks — AUD-001: auditoria como etapa orquestrada

Repo: `ai-harness`. Ordem com prove-it: o teste falha antes e passa depois.
Sem commit nem push sem pedido explicito.

- [x] **T-1 — Teste do contrato de etapa (RED).** Criar `scripts/check-audit-stage.mjs` (padrao
  dos checks: `ok()`, mutacao negativa, exit 1). Deve asserir: `audit` em `StageName` e em
  `STAGE_CONFIG`; `STAGE_CONFIG.audit.specialists` tem os 4 agentes; `buildFanOutPlan('audit')`
  devolve 4 especialistas; `resolveSpecialists('audit')` usa o modelo proprio de cada e recusa
  `tier: fast`. Roda e **falha** hoje (nao existe `audit`). Cobre CA-1, CA-2, CA-3.
- [x] **T-2 — `audit` como etapa (GREEN).** `src/context/stages.ts` (+`audit` em `StageName`,
  `STAGE_CONFIG.audit`); `src/context/KiroAgentSync.ts` (`TOOLS_BY_STAGE.audit`, `STAGE_BRIEF.audit`);
  `src/cli/command-registry.ts` (`stagePersona.audit`); `.harness/context.json` do IN
  (`agents.byStage.audit` + `specialists`); estender `scripts/check-fanout-plan.mjs` para `audit`.
  Roda `check-audit-stage` -> verde.
- [x] **T-3 — Teste do `--agentes` (RED).** Criar `scripts/check-audit-fanout.mjs` com provider
  fake (padrao de `check-orchestrator-fanout.mjs`): `runFanOut` chamado com 4 especialistas;
  falha de um especialista vira `<persona>.md` com `status: erro` e os demais continuam. Cobre CA-4, CA-5.
- [x] **T-4 — Implementar `ai verify audit --agentes` (GREEN).** Novo `src/audit/AuditFanOut.ts`
  (funcoes puras: `buildAuditSpecialists`, `writeAgentReports`, `renderAgentReport`);
  `src/cli/audit-commands.ts` com a flag `--agentes` (e `--timeout-ms`), chamando `Orchestrator.runFanOut`
  e gravando `qa-harness/laudos/<ID>-agentes-<data>/`.
- [x] **T-5 — Atribuicao de custo (RED->GREEN).** `scripts/check-audit-usage.mjs`: janela
  `[{etapa:'audit', persona:'audit', inicio, fim}]` em `.harness/audit/windows.json`; `loadWindows`
  em `src/core/KiroUsage.ts`; `atribuirEtapa(turnos, janelas)` devolve `etapa: 'audit'`;
  `resumirUso` mostra `porEtapa.audit` (nao `nao-atribuido`). Cobre CA-6.
- [x] **T-6 — Agentes gerados + gate verde (GREEN).** `ai ops kiro sync-agents --emit` no IN
  (cria `harness-audit.json` e `harness-debrief.json`); `ai ops kiro check-agents` -> exit 0;
  estender `scripts/check-kiro-agents.mjs` com `debrief` na fixture. Cobre CA-7, CA-8.
- [x] **T-7 — Docs + superficie.** `docs/glossario.md` (linha `ai verify audit --agentes`),
  `docs/auditoria.md` (Fan-out cita `audit`), `docs/arquitetura.md` (tabela de specialists).
  Cobre CA-9.
- [x] **T-8 — Suite completa.** `npm run build && npm run typecheck && npm run check` (exit 0).
  Cobre CA-10.
- [x] **T-9 — Prosa do alvo.** Trocar no `auditoria-in.json` (IN) o "dispare no MESMO turno por
  `kiro-cli chat` em shell" por `ai verify audit <ID> --agentes`.

## Arquivos (conferir com `git diff --name-only`)

Novos: `spec/AUD-001-.../` (esta spec), `src/audit/AuditFanOut.ts`, `scripts/check-audit-stage.mjs`,
`scripts/check-audit-fanout.mjs`, `scripts/check-audit-usage.mjs`.
Alterados: `src/context/stages.ts`, `src/context/KiroAgentSync.ts`, `src/cli/command-registry.ts`,
`src/cli/audit-commands.ts`, `src/core/KiroUsage.ts`, `src/cli/lessons-commands.ts`,
`scripts/check-fanout-plan.mjs`, `scripts/check-kiro-agents.mjs`, `docs/glossario.md`,
`docs/auditoria.md`, `docs/arquitetura.md`, `package.json` (scripts `check:audit-stage`,
`check:audit-fanout`, `check:audit-usage` no `check`).

## Andamento

- 2026-12-16: spec criada e T-1..T-9 executados; `npm run check` exit 0; `ai spec review AUD-001` = ok pode aprovar.
