# PHASE-05 U3 (Parte 5) — IntegrationManager

## Entregue
- `src/runtime/IntegrationManager.ts`: `integrateTask` — rebase da branch da
  tarefa sobre `harness/<trace>/integration` (na worktree da tarefa), conflito →
  `needs_rebase` (aborta rebase e devolve os arquivos), verificador da tarefa,
  `merge --no-ff` (um commit por tarefa), verificador de integração → falha:
  `revert -m 1` do merge e `integration_failed`.
- `scripts/check-integration-manager.mjs` (8 ok) ligado ao `check:all`.

## Casos
- P-09: 1 commit por tarefa (`integrate T-1`).
- PAR-02: branch do usuário não reescrita (mesmo ref antes/depois).
- PAR-03: verificador de integração falha → revert (-m 1 do merge) e blocked.
- P-07: duas tarefas editam a mesma linha → 2ª `needs_rebase`.

## Nota de implementação
O `git revert` de um merge commit (`--no-ff`) exige `-m 1` (mainline) — sem isso o
revert falha silenciosamente e o arquivo continua na integração (pego pelo teste).
