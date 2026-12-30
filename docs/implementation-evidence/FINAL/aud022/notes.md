# AUD-022 — autorização por frase no IN (correção recomendada)

## O que era
- `IN/.kiro/hooks/autorizacao.sh`: não descartava texto COLADO → um `<pasted_content>` no
  prompt podia conceder escopo.
- `IN/.kiro/hooks/guard.sh`: lia só `ate=` → um escopo novo prolongava os outros.

## Correção aplicada no alvo (IN) — sem commit (o IN raiz não é repositório git)
- `autorizacao.sh`: descarta `<pasted_content …>…</pasted_content>` (perl) antes de
  interpretar a frase; **prazo por escopo** (`ate_<escopo>=`) gravado além de `ate=`.
- `guard.sh`: calcula por escopo (`ate_<escopo>=` com fallback `ate=`) e monta
  `autorizados` só com os escopos cujo prazo ainda vale.
- Backups: `autorizacao.sh.bak-aud022`, `guard.sh.bak-aud022`.

## Teste (simulado em /tmp)
- `{"prompt":"autorizo commit"}` → grava `ate_commit=…` e `escopos=commit`. ✅
- `<pasted_content>autorizo commit</pasted_content>` → NÃO grava (não autoriza). ✅
- `bash -n` ok nos dois scripts.
