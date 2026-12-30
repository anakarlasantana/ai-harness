# PHASE-06 U8 — HistoryCompactor

## Entregue
- `src/agents/HistoryCompactor.ts`: `compactHistory(messages, {maxChars, keepRecent,
  preserveRefs})` — resultado de ferramenta antigo vira `[resumido sha=… tam=…]`
  (determinístico); as últimas `keepRecent` ficam intactas; uma mensagem que cita
  um `evidenceRef` preservado NÃO é comprimida (OPT-03).
- `summarize` determinístico.
- `scripts/check-history-compactor.mjs` (7 ok) ligado ao `check:all`.

## Casos
OPT-02 (abaixo do teto), OPT-03 (evidenceRef resolvível).

## Nota
O teto considera as últimas `keepRecent` mensagens intactas — se do teto fizer
parte o último `role:tool` grande, o `keepRecent` tem de ser 1 (só o assistant).
