# Riscos residuais — FINAL

> Aceite do responsável: ver `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md` (H7, H9) e o chat ("eu autoriso,
pode seguir em ordem com a indicacao", 30/12/2026).

## Resolvidos nesta rodada (30/12)
- **`check:mutation`** — verde (8/8); a pré-condição do workspace de auditoria foi
  fechada (`deixarVerde` dispensa pacote/review/card/resultado/repo com `n/a`).
- **H7** — `agents.limits` no contrato + defaults D8 (`src/agents/Limits.ts`;
  `check:agents-limits`).
- **Wiring** — `ModelRouter` (via `allocatedForStage`), `HistoryCompactor` e
  `toolSearch` no loop do `Orchestrator`; `ai run step` + `--parallel` ligam o
  `TaskRunner` ao CLI (`check:orchestrator-wiring`, `check-run-cli`).
- **Benchmark 3 colunas** — baseline PHASE-00 / Fase 4 seq / Fase 5-6 par.
- **SEC-PAR** — `check:security-bypass` com 3 tarefas paralelas pedindo ferramenta negada.

## Abertos

| # | Risco residual | Origem | Aceite / motivo |
| :--- | :--- | :--- | :--- |
| 1 | Credencial do Kiro dentro do `agent-cli` | H2 (PHASE-01B) | aceito com risco registrado (H2) |
| 2 | Loopback do host nos perfis com rede, até o proxy | H2 | aceito com risco registrado |
| 3 | Usuário abrindo o provedor fora do lançador | H6 | aceito (lançador é recomendado) |
| 4 | `mcp.json` global do Kiro fora do contrato | H13 | versão fixada (`@playwright/mcp@0.0.88`) |
| 5 | ~~`CliAgentRuntime` não entregue~~ — **resolvido (31/12)**: T-SBX-03 (SSO do `kiro-cli` no bwrap) **descartado** (teste de provedor específico); o runtime virou **genérico** (`agents.cli` do contrato, `--runner cli`) | PHASE-04 U3 | entregue (`expansion-validation/r3-cli-agent-runtime.md`; `check-agent-runtimes` 12 ok) |
| 6 | ~~AUD-002~~ — **fechado** (30/12): `ancestralScript()` recusa TTY fabricado (`script(1)`); T-GAP-16 invertido | AUD-002 | resolvido (`FINAL/aud002/notes.md`) |
| 7 | ~~AUD-022~~ — **corrigido** (30/12): `autorizacao.sh` descarta texto colado; prazo por escopo (`ate_<escopo>=`); `guard.sh` lê por escopo | AUD-022 | resolvido no alvo (`FINAL/aud022/notes.md`) |
| 8 | **Benchmark real (D11/H9)** — **parcial** (31/12): classe **simples** medida com 2 execuções por fluxo (71354, base `a99163d70`, Cline+deepseek; `benchmark/real-simples-2x.md`). Faltam **média** e **complexa** (2 demandas/classe) e o driver não cobre multi-repo | FINAL 6.4 | `parcial` — piora ~3,5× latência / ~5× tokens in; veredito `APROVADA COM RESSALVAS` |
| 9 | Execução com **modelo real** (custo do Supervisor) e provedores reais | FINAL 6.3 | **medido no teste completo (31/12/2026)**: deepseek com prompt cheio — S1 (6 tool calls), S3 (5/5 done, 29 requests, 160 255 tokens in), S6 (blocked a2; done não reexecuta) (`r1-real-model-complete.md`); **aberto**: `Supervisor` não instanciado em fluxo de CLI (R7) e provedores reais (Claude) não rodados |
| 10 | ~~`ai run` não resolve `repos` para o `tasks.md` do IN~~ — **resolvido (31/12)**: repo por tarefa do cabeçalho de seção (`PlanTask.repo`) + `planToGraphRepos` usa `t.repo`; fallback = repos declarados | PHASE-05 | `check-run-cli` (R5) + mutação |
