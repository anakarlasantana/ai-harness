# PHASE-06 U9 — benchmark comparativo (sintético)

## Entregue
- `scripts/bench-parallel.mjs`: cenários S1–S6 com o `TaskRunner` em dois modos
  (`maxParallel=1` = Fase 3/4 sequencial; `maxParallel=3` = Fase 5-6). Mede mediana
  e p90 do tempo por cenário; registra o Δ. Números **sintéticos** (latência fictícia).
- Relatório em `docs/implementation-evidence/benchmark/parallel-report.md`.

## Observação (sem omissão)
Alguns cenários deram Δ negativo (ruído de medição com latência de 5 ms) — está no
relatório como medido. O benchmark real de custo é o `scripts/bench-harness.mjs`
(PHASE-00).

## Pendência
A comparação com a linha de base da PHASE-00 (3 colunas: baseline / Fase 4 / Fase 5-6)
foi feita só com o `TaskRunner` sintético; os cenários reais S1–S6 do `bench-harness`
não foram re-executados nesta rodada.
