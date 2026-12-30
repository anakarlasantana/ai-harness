# PHASE-03 U8 — comandos `ai run`

## Entregue
- `src/cli/run-commands.ts`: `ai run start|status|resume|cancel|rollback`
  (registrado no `command-registry`). O `start` lê `tarefas.md`/`tasks.md` do
  `spec/<id>`, gera o grafo (`planToGraph`) e grava o checkpoint (`TaskStore`); cria
  a branch de integração por repositório. `status --json` lista o estado; `resume`
  libera tarefa `running` (done não reexecuta); `cancel`; `rollback` (rolled_back).
- `docs/glossario.md`: 5 linhas novas (`ai run start/status/resume/cancel/rollback`)
  — `check-cli` 78 comandos visíveis.
- `scripts/check-run-cli.mjs` (4 ok) ligado ao `check:all`.
