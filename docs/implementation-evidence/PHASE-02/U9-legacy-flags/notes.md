# PHASE-02 U9 — bandeiras legadas removidas

## Estado
As bandeiras temporárias `policy: legacy` (1A) e `approval.mode: legacy` (1B) nunca
chegaram ao código (não existem em `src/`). O critério 5 é a sua **ausência**, que fica
fixada por uma busca estática:

- `scripts/check-legacy-flags.mjs` (3 ok) ligado ao `check:all`
  - nenhum `policy: 'legacy'`/`approval.mode: legacy` em `src/`;
  - `McpRegistry` e `CodeGateCheck` sem `legacy`.
- Mutante que reintroduz a bandeira em `McpRegistry` reprova.

## Nota
Não houve remoção de código porque não havia código a remover; o check fecha o
critério (se alguém reintroduzir a bandeira, o `npm run check` reprova).
