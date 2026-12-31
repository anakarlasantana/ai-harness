# Carga de testes da EXPANSÃO (PHASE-02..06) — P1 + P2

## P1 — `npm run validate:expansion` (novo)
`scripts/validate-expansion.mjs`: roda os checks de PROPÓSITO das fases 2–6 numa
passada + `check:security-bypass`, `coverage:ratchet`, `check:mutation` + `npm run
check` completo, com veredito consolidado (mesmo molde do `validate-delivery.mjs`, que
só cobre PHASE-00/01A/01B/01C).

Lista (38 de propósito + 3 transversais): tool-registry, tool-router, tool-permission,
arg-validator, tool-executor, content-trust, tool-runtime, tool-discovery, legacy-flags,
task-graph, task-store, plan-to-graph, workspace-manager, provider-signal-usage,
verification-engine, task-runner, run-cli, checkpoint-manager, agent-orientation,
agent-registry, agent-manager, agents-limits, triage, grant-descriptor, supervisor,
consolidator, agent-runtimes, task-runner-parallel, scope-overlap, integration-manager,
parallel-rollback, model-router, budget-pool, history-compactor,
tool-discovery-ondemand, orchestrator-wiring, runner-cline.

## P2 — jornada e2e do loop agentic (`check-agentic-journey`, no `check:all`)
Determinística (0 token), via CLI, com `cline` falso (`CLINE_BIN`) que escreve o
arquivo dentro do escopo:

1. `ai run start tr JOURNEY-1 --supervisor auto --parallel 1` → grafo com 2 tarefas +
   branch de integração `harness/tr/integration`;
2. `ai run step tr --runner cline` → worktree por tarefa → agente escreve `src/T-N.js`
   → `VerificationEngine` (diff no escopo) → tarefa `done` + **evidência** por tarefa;
3. `consolidated.json` (Consolidator) → `allFinal=true` e 1 entrada por tarefa;
4. `ai run status --json` → as 2 tarefas `done`;
5. PAR-02: HEAD do usuário intocado.

### Dois gaps do loop que a jornada expôs (corrigidos nesta unidade)
- **`TaskRunner` não registrava `evidence`** — o Consolidator lê `task.evidence` e o
  relatório saía sem evidência. Agora, no `done`, grava
  `{ kind: 'diff', ref: <arquivos do diff>, ok: true, at }`.
- **`ai run step` não gerava o relatório consolidado** — o `Consolidator` existia
  (com check) mas não era chamado pelo fluxo. Agora grava
  `<HARNESS_HOME>/runs/<target>/<trace>/consolidated.json`.

### Evidência
- `node scripts/check-agentic-journey.mjs` → 13 ok.
- Mutante (evidência desligada) → o check reprova (`[0,0]`).
- `npm run check` → 134 `tudo ok`, 0 FALHOU.
