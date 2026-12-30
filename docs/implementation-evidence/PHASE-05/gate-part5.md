# Gate — PHASE 05-06, **Parte 5** (paralelismo e integração)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.
> A Parte 6 só começa com este gate aprovado e registrado (spec 3.10).

## Unidades (spec 3.5, Parte 5)

| U | Entrega | Estado |
|---|---|---|
| U1 | Escalonador paralelo (`TaskRunner` com `maxParallel`) | ✅ |
| U2 | Sobreposição de escopo (`TaskGraph`: `overlapPairs`, `addImplicitDependency`) | ✅ |
| U3 | `IntegrationManager` (rebase, conflito → needs_rebase, merge --no-ff, verificação) | ✅ |
| U4 | Rollback na integração (P-10 em paralelo) | ✅ |

## Critérios de aceite (spec 3.7, Parte 5)

1. P-01, P-02, P-04, P-05, P-07, P-09, P-10, PAR-01…03 e SEC-PAR passam:
   - ✅ P-01/P-02/P-04/P-05 — `check-task-runner-parallel` (5 ok);
   - ✅ PAR-01 — `check-scope-overlap` (8 ok);
   - ✅ P-07/P-09/PAR-02/PAR-03 — `check-integration-manager` (8 ok);
   - ✅ P-10 em paralelo — `check-parallel-rollback` (4 ok);
   - ⚠️ **SEC-PAR** (todos os casos do `check:security-bypass` com `maxParallel>1`): o
     agregador `check:security-bypass` não existe como script próprio; os casos de
     segurança (T-16…T-19, ESC-01…03) rodam em série, não há execução paralela própria.
2. A branch do usuário e a árvore de trabalho ficam intocadas — ✅ PAR-02 (ref antes =
   depois) + `check-workspace-manager` (hash da árvore).
3. Nenhuma alteração perdida em conflito — ✅ P-07 (`needs_rebase`; o rebase é abortado
   e o agente recebe os arquivos; nada é perdido).

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` | `docs/implementation-evidence/PHASE-05/final-check-output.txt` | ver arquivo |
| `check-task-runner-parallel` | 5 ok | `.../U1-parallel-scheduler/` |
| `check-scope-overlap` | 8 ok | `.../U2-scope-overlap/` |
| `check-integration-manager` | 8 ok | `.../U3-integration-manager/` |
| `check-parallel-rollback` | 4 ok | `.../U4-parallel-rollback/` |
| `check-task-runner` (sequencial, 03) | verde | `docs/implementation-evidence/PHASE-03/U7-task-runner/` |

## Pendências (a decidir no gate)

- **SEC-PAR**: não há `check:security-bypass` agregador nem execução dos casos de
  segurança com `maxParallel>1`; os casos de segurança existentes correm em série.
- O `TaskRunner` paralelo não foi plugado ao `ai run` (o comando ainda usa o caminho
  sequencial da Fase 3); a ligação `maxParallel` → `ai run` fica na Parte 6.
- `maxParallel` de produção depende de H7 (em aberto).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("eu autoriso, pode seguir em ordem com a indicacao"). U1–U4; P-01/02/04/05, P-07/09/10, PAR-01..03 ok; pendências: SEC-PAR (check:security-bypass inexistente), benchmark 3 colunas, maxParallel depende de H7. |
