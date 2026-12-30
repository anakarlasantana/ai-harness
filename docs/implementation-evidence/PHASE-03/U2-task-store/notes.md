# PHASE-03 U2 — TaskStore (checkpoint)

## Entregue
- `src/runtime/TaskStore.ts`: grava `<HARNESS_HOME>/runs/<target>/<trace>/graph.json`
  de forma ATÔMICA (open + write + fsync + rename), reaproveitando o padrão do
  `ExecutionMemory.writeAtomic`. `load()` devolve `TaskGraph | null`.
- `scripts/check-task-store.mjs` (6 ok) ligado ao `check:all`.

## Casos
- roundtrip save→load preserva o estado;
- `.tmp` órfão (processo morto no meio da gravação) NÃO é lido — o grafo legível
  anterior permanece;
- nenhum `.tmp` sobra depois do save (rename atômico).
