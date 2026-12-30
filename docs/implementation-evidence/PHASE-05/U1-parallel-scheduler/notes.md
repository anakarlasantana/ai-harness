# PHASE-05 U1 (Parte 5) — escalonador paralelo

## Entregue
- `src/runtime/TaskRunner.ts`: `maxParallel` (default 1 = sequencial). Com > 1,
  despacha as tarefas `ready` até o teto; `Promise.race` libera vaga; falha isolada
  não derruba as outras; `observedMaxParallel` para P-02.
- `src/runtime/TaskGraph.ts`: `readyTasks()` (tarefas em `ready`).
- `scripts/check-task-runner-parallel.mjs` (5 ok) ligado ao `check:all`.

## Casos
P-01 (3 independentes, tempo < soma; concorrência 3), P-02 (maxParallel=2 → ≤2),
P-04 (1 de 3 falha → 2 done), P-05 (timeout de um não derruba os outros).
