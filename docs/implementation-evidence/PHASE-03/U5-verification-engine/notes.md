# PHASE-03 U5 — VerificationEngine

## Entregue
- `src/runtime/VerificationEngine.ts`: `verify({task, worktree, attemptStartedAt, runCommand})`
  — a tarefa só vai a `done` se: (1) o diff da worktree (`worktreeDiff`) está no
  `scope` (globs); (2) os comandos do verificador passam na worktree; (3) cada
  `claims[].evidenceRef` aponta para artefato existente e mais novo que o início da
  tentativa. `out_of_scope`, `verifier_failed`, `missing_evidence`, `stale_evidence`.
- O texto do modelo NUNCA vale como evidência (sem claim válida → não `done`).
- `scripts/check-verification-engine.mjs` (12 ok) ligado ao `check:all`.

## Casos
- RUN-01: diff fora do escopo → `out_of_scope`; `filesChanged` é o diff real da worktree.
- RUN-02: `evidenceRef` inexistente → `missing_evidence`; antigo → `stale_evidence`.
- SUP-11: o fake diz "pronto" sem o verificador passar → não ok (`verifier_failed`).
