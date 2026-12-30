# Gate — PHASE 05-06, **Parte 6** (otimização)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades (spec 3.5, Parte 6)

| U | Entrega | Estado |
|---|---|---|
| U5 | `ModelRouter` + provedor por tarefa | ✅ |
| U6 | `BudgetGuard` aplicado em paralelo (`SharedBudgetPool`, BUD-02) | ✅ |
| U7 | Descoberta sob demanda (`indexFor`/`expand`, OPT-01) | ✅ |
| U8 | `HistoryCompactor` (OPT-02/03) | ✅ |
| U9 | Benchmark comparativo sintético | ✅ |

## Critérios de aceite (spec 3.7, Parte 6)

1. MR-01…04, BUD-02 e OPT-01…03 passam — ✅
   `check-model-router` (6 ok), `check-budget-pool` (9 ok),
   `check-tool-discovery-ondemand` (6 ok), `check-history-compactor` (7 ok).
2. O relatório do benchmark mostra, para cada cenário, os valores e a diferença —
   ⚠️ parcial: `bench-parallel.mjs` cobre S1–S6 no `TaskRunner` (seq × par) e
   registra o Δ; as **3 colunas** (baseline PHASE-00 / Fase 4 / Fase 5-6) não foram
   reunidas num só relatório.
3. Uma piora em qualquer métrica aparece escrita — ✅ (o relatório regista os Δ
   negativos sem omissão).
4. A trava de julgamento e a de lição incompleta continuam valendo — ✅ MR-01, MR-04.
5. Nenhum teste de segurança mudou de resultado — ✅ 130 `tudo ok`, 0 falhas.

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` | ver `final-check-output.txt` | `docs/implementation-evidence/PHASE-06/` |
| `check-model-router` | 6 ok | `.../U5-model-router/` |
| `check-budget-pool` | 9 ok | `.../U6-budget-pool/` |
| `check-tool-discovery-ondemand` | 6 ok | `.../U7-discovery-ondemand/` |
| `check-history-compactor` | 7 ok | `.../U8-history-compactor/` |
| `bench-parallel.mjs` | ok (S1–S6) | `.../U9-benchmark/`, `benchmark/parallel-report.md` |

## Pendências (a decidir no gate)

- **Benchmark comparativo completo (3 colunas)**: não foi reunido; só o `TaskRunner`
  seq × par em S1–S6 sintético + o `bench-harness.mjs` (PHASE-00) separado.
- A bandeira `toolSearch.native` (tool search nativo do provedor) não foi ligada —
  só a expansão sob demanda no `ToolExecutor` (`indexFor`/`expand`).
- O `HistoryCompactor` e o `ModelRouter` não estão plugados ao loop real do
  `Orchestrator` (estão testados por unidade).
- `maxParallel` de produção depende de H7 (em aberto).
- **SEC-PAR** segue pendente da Parte 5 (`check:security-bypass` agregador).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("eu autoriso, pode seguir em ordem com a indicacao"). U5–U9; MR-01..04, BUD-02, OPT-01..03 ok; pendências: benchmark 3 colunas, toolSearch.native, HistoryCompactor/ModelRouter não plugados ao loop, H7. Financiamento de H9: aprovado com benchmark real; se não houver H9, veredito APROVADA COM RESSALVAS (spec 6.5). |
