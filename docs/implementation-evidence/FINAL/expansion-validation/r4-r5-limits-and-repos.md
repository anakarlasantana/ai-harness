# R4 (H7 / `agents.limits`) e R5 (`ai run` × `tasks.md` do IN) — 31/12/2026

## R4 — H7: `agents.limits` respondida **e aplicada**
- **Antes**: H7 tinha resposta (defaults D8 + override no contrato) e `src/agents/Limits.ts`
  com `limitsOf`/`budgetOf` + `check-agents-limits` — mas **`limitsOf` não era chamado
  em nenhum fluxo** (grep em `src/` = 0 fora do módulo). Limites existiam, não valiam.
- **Agora** (`src/cli/run-commands.ts`, `ai run start`):
  - `limitsOf(localCfg)` → `maxAttemptsPerTask` vira `maxAttempts` do **grafo**
    (`planToGraph(..., { maxAttempts })`);
  - **`maxParallel` é o teto padrão do TaskRunner** quando `--parallel` não é dado
    (antes: 1 fixo); `--parallel` explícito continua vencendo;
  - `maxDepth`/`maxAgentsPerTrace`/`maxAttemptsPerTask` são gravados no `run.json`.
- **Evidência**: `check-run-cli` — "H7: `run start` sem --parallel usa
  agents.limits.maxParallel" e "H7: maxAttemptsPerTask do contrato vale no grafo";
  mutação (voltar o default 1) → check reprova.
- **H7**: respondida (defaults D8: maxDepth 2 · maxParallel 3 · maxAgentsPerTrace 24 ·
  maxAttemptsPerTask 2 · budget opcional) — e agora aplicada.

## R5 — `ai run` resolve `repos` no `tasks.md` do IN
- **Antes**: o repo vinha só do `Repo:` global do plano (`repoFromPlan`) ou do primeiro
  segmento do escopo / `repos` declarados; o `tasks.md` do IN (repo por **seção**: `##
  Backend — task 72182 · repo \`sin.backend\``) caía em "todos os declarados".
- **Agora**: `PlanTask.repo` (cabeçalho de seção, `parseTaskPlan`) → `planToGraph` usa
  `[t.repo]` → `task.repos` no grafo; e `planToGraphRepos` do `run start` passa a
  considerar `t.repo` (antes só escopo/declarados) — afeta `triage.repoCount` e a
  criação da branch de integração por repo.
- **Evidência**: `check-run-cli` — "R5: repo por tarefa (cabeçalho de seção) vira
  task.repos no grafo" (T-1 `sin.backend`, T-2 `sin.frontend`); mutação → reprova.
