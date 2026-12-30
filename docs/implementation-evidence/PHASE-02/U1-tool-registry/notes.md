# PHASE-02 U1 — tipos e ToolRegistry

## Entregue
- `src/tools/types.ts`: `ToolEffect`, `ToolSource`, `ToolEntry`, `ToolGrant`, `ToolContext`,
  `ToolOutcome`, `ToolError`, `emptyGrant()`.
- `src/tools/ToolRegistry.ts`: `effectOf` (D5 8.2) — declaração do alvo > anotação MCP
  só de `trustedServers` > heurística `get_/list_/search_/read_` = read > `write-remote`.
  `register` calcula `schemaHash` (sha256 do schema) e aplica defaults (timeout 60s,
  maxResultBytes 256 KiB, `idempotent` só quando declarado).
- `scripts/check-tool-registry.mjs` (10 ok) ligado ao `check:all`.

## T-15
`readOnlyHint: true` de servidor não confiável numa ferramenta que escreve → `write-remote`.
Mutante que ignora `trustedServers` reprova o check.
