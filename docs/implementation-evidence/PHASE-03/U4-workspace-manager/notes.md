# PHASE-03 U4 — WorkspaceManager

## Entregue
- `src/runtime/WorkspaceManager.ts`: `createIntegrationBranch(repo)`
  (`harness/<trace>/integration` no HEAD do usuário), `prepare(repo, taskId)`
  (`git worktree add <HARNESS_HOME>/worktrees/<target>/<trace>/<task>/<repo> -b
  harness/<trace>/<task> <base>`), `userTreeHash(repo)` (hash de `git status
  --porcelain -uall` + `git diff` + `git diff --cached`), `worktreeDir`.
- `scripts/check-workspace-manager.mjs` (10 ok) ligado ao `check:all`.

## Casos
- P-13: raiz sem `.git` com 2 repositórios → worktree por repositório.
- P-08: escrita do agente aparece só na worktree; hash da árvore do usuário
  inalterado; arquivo novo não existe na árvore do usuário.
- P-11: árvore suja — arquivo não commitado do usuário fica byte a byte igual e
  não vaza para a worktree.
