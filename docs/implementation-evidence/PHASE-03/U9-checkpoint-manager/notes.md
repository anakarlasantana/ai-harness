# PHASE-03 U9 — CheckpointManager (rollback por tarefa)

## Entregue
- `src/runtime/CheckpointManager.ts`: `rollbackTask(repo, taskId, integrated)`
  — antes da integração: remove a worktree e a branch (`git worktree remove`,
  `git branch -D`); depois: `git revert --no-edit <sha>` na branch de integração.
  Nunca usa `reset` nem força; conflito → `action: 'conflict'` (o chamador põe a
  tarefa em `blocked`).
- `ai run rollback` (U8) passou a usar o CheckpointManager.
- `scripts/check-checkpoint-manager.mjs` (7 ok) ligado ao `check:all`.

## Casos
- P-10: rollback da tarefa 2 de 3 — worktree 2 removida; 1 e 3 preservadas;
  branch 2 removida; branches 1 e 3 preservadas; árvore do usuário intocada (hash).
