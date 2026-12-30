# PHASE-04 U4 — descritor de concessão (sandbox)

## Entregue
- `src/agents/GrantDescriptor.ts`: `newGrantKey()` (chave HMAC efêmera em memória),
  `signDescriptor`/`verifyDescriptor` (HMAC-SHA256 sobre JSON canônico; timing-safe;
  prazo), `canSpawnInSandbox` (falha fechada sem descritor; depth > maxDepth nega).
- `scripts/check-grant-descriptor.mjs` (7 ok) ligado ao `check:all`.

## Casos
- ESC-01: `ai` no sandbox SEM descritor → sem fan-out/spawn (falha fechada).
- ESC-02: descritor adulterado (orçamento aumentado) → assinatura inválida.
- DEL-02: depth > maxDepth → spawn negado. Expirado → recusa. Chave errada → recusa.
