# PHASE-05 U4 (Parte 5) — rollback na integração

## Entregue
- `CheckpointManager.rollbackTask(repo, taskId, integrated=true)` já revertia o
  commit da tarefa; o teste novo prova o cenário PARALELO (P-10 em paralelo):
  3 tarefas integradas (1 commit cada) → rollback da tarefa 2 preserva 1 e 3.
- `scripts/check-parallel-rollback.mjs` (4 ok) ligado ao `check:all`.

## P-10
Rollback da tarefa 2: `reverted`; T-1 e T-3 preservadas; T-2 removida da integração.
