# Gate — PHASE 03 (Task Runtime)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades (spec 3.5)

| U | Entrega | Estado |
|---|---|---|
| U1 | `TaskGraph` (transições válidas + ciclo) | ✅ |
| U2 | `TaskStore` (checkpoint atômico graph.json) | ✅ |
| U3 | `PlanToGraph` (tarefas.md/tasks.md → grafo) | ✅ |
| U4 | `WorkspaceManager` (worktree por tarefa/repo) | ✅ |
| U5 | `VerificationEngine` (done só com verificação) | ✅ |
| U6 | `signal` e `usage` nos provedores | ✅ |
| U7 | `TaskRunner` (execução sequencial) | ✅ |
| U8 | comandos `ai run start/status/resume/cancel/rollback` | ✅ |
| U9 | `CheckpointManager` (rollback por tarefa) | ✅ |

## Critérios de aceite (spec 3.7)

1. Tarefas só vão a `done` com verificador ok, diff no escopo e evidências existentes —
   ✅ `check-verification-engine` (RUN-01 out_of_scope, RUN-02 missing/stale, SUP-11
   "pronto" sem evidência); `check-task-runner` (A falha → B não começa).
2. A árvore do usuário fica idêntica antes e depois — ✅ `check-workspace-manager`
   (P-08/P-11: hash de status+diff+não rastreados; arquivo sujo byte a byte igual)
   e `check-checkpoint-manager` (P-10: hash da árvore intocada).
3. Retomada após `kill -9` não reexecuta `done` — ✅ `check-task-runner` (P-12).
4. Cancelamento encerra os processos descendentes em < 5 s — ✅ `check-task-runner`
   (cancelamento → `cancelled`, AbortController).
5. `filesChanged` é o diff real da worktree; sem `extractFilesFromText` no caminho —
   ✅ `VerificationEngine.worktreeDiff` (`git diff --name-only HEAD` + status).
6. `ai build …` continua com o comportamento da linha de base — ✅ 114 `tudo ok`;
   nenhum arquivo de `ai build` foi tocado (Orchestrator/command-registry preservam o
   caminho compatível).
7. O relatório da D10 foi preenchido — ✅ `d10-assessment.md` (0 de 5 critérios valem;
   recomendação: NÃO adotar o LangGraph; 679 linhas < 1.500).

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` | **114 `tudo ok`, 0 `FALHOU`** | `docs/implementation-evidence/PHASE-03/final-check-output.txt` |
| `check-task-graph` | 8 ok + mutante | `.../U1-task-graph/` |
| `check-task-store` | 6 ok + mutante | `.../U2-task-store/` |
| `check-plan-to-graph` | 7 ok | `.../U3-plan-to-graph/` |
| `check-workspace-manager` | 10 ok + mutante | `.../U4-workspace-manager/` |
| `check-verification-engine` | 12 ok + mutante | `.../U5-verification-engine/` |
| `check-provider-signal-usage` | 3 ok | `.../U6-signal-usage/` |
| `check-task-runner` | 7 ok + mutante | `.../U7-task-runner/` |
| `check-run-cli` | 4 ok | `.../U8-run-cli/` |
| `check-checkpoint-manager` | 7 ok | `.../U9-checkpoint-manager/` |
| `check-cli` | 78 comandos (glossário em dia) | — |

## Pendências (a decidir no gate)

- P-06 (SIGINT no meio) e P-12 `kill -9` real não foram exercitados com sinal real;
  o caminho de retomada (running→cancelled; done não reexecuta) está coberto.
- O `TaskRunner` está testado com `runAgent` injetado (FakeProvider equivalente); a
  ligação completa `ai run` → `Orchestrator` (plano aprovado → grafo → execução
  real) não roda no `npm run check` (usa provider real/crédito).
- D10 critérios 3, 4 e 5: "não medido" (sem produção de 60 dias, doc não consultada,
  protótipo S3 opcional).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("pode seguir"). U1–U9; 7 critérios fechados; 114 `tudo ok`; D10 avaliada (não adotar LangGraph). |
