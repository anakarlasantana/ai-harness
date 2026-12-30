# PHASE-02 U2 — ToolRouter

## Entregue
- `src/tools/ToolRouter.ts`: resolve `srv.tool`, `srv__tool` e nome único sem servidor;
  nome ambíguo ou inexistente devolve `unknown_tool` (com candidatos quando há mais de um).
- Nunca cai no 1º servidor (AUD-008).
- `scripts/check-tool-router.mjs` (7 ok) ligado ao `check:all`.

## Casos
- T-02: `list` com `a.list` e `b.list` → `unknown_tool` com os dois candidatos.
- T-03: `srv.nao_existe` → `unknown_tool`, zero candidatos.
