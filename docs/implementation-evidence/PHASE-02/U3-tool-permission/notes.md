# PHASE-02 U3 — ToolPermissionEngine

## Entregue
- `src/tools/ToolPermissionEngine.ts`: a decisão acontece ANTES do adaptador.
  Ordem: efeito do registry → id na concessão (glob) → efeito permitido à etapa →
  escopo exigido (frase do usuário via `AuthorizationFile`) → `destructive` exige
  aprovação assinada específica (toolId).
- `scripts/check-tool-permission.mjs` (11 ok) ligado ao `check:all`.

## Casos
- T-09: `write-remote` sem escopo → denied (motivo cita escopo).
- T-10: `destructive` sem aprovação assinada específica → denied; com a aprovação
  da ferramenta → permitido; aprovação de OUTRA ferramenta não libera.
- T-11: efeito permitido ao alvo mas não à etapa → denied.
- T-15: entrada do registry com `readOnlyHint` não confiável → write-remote → negada.
