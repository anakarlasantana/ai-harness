# PHASE-02 U6 — ContentTrust

## Entregue
- `src/security/ContentTrust.ts`: `wrapData(origin, content, sha)` gera
  `<<<DADO origem="…" sha="…">>>\n…\n<<<FIM DADO>>>`; `escapeData` neutraliza
  qualquer marcador — inclusive um `<<<FIM DADO>>>` forjado (T-17);
  `isWrapped`; `DATA_INSTRUCTION` (instrução fixa que o ContextAssembler deve embutir).
- O `ToolExecutor` usa o `wrapData` do ContentTrust por padrão.
- `scripts/check-content-trust.mjs` (8 ok) ligado ao `check:all`.

## Pendente para a U7
`ContextAssembler` ainda não embute `DATA_INSTRUCTION` — entra na integração (U7).
