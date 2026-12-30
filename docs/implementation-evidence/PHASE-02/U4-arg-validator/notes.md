# PHASE-02 U4 — ArgValidator

## Entregue
- `src/tools/ArgValidator.ts`: JSON Schema mínimo próprio (type, required, enum,
  pattern, maxLength, items, properties) + `argRules` (nome → regex). Sem dependência nova.
- Esquema exótico (`oneOf`/`anyOf`/`allOf`/`$ref`/`if`/`then`/`else`/`not`) é **recusado**
  com motivo (`invalid_args`) — nunca aprovado em silêncio.
- `scripts/check-arg-validator.mjs` (11 ok) ligado ao `check:all`.
