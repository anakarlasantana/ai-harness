# PHASE-02 U7 — integração com o Orchestrator

## Entregue
- `src/tools/ToolRuntimeCompat.ts`: `buildCompatExecutor` (a partir do McpManager,
  registry e `mcpTools` da etapa) e `grantFor`; adaptador de compatibilidade.
- `Orchestrator`: `RunOptions.toolExecutor` / `grant` (opcionais) e `toolRuntime: true`
  que constrói o executor depois de `mcp.start()`. `executeOne` passa pelo caminho
  único (`toolExecutor.execute`), mantendo o caminho compatível quando ausente
  (spec 3.9: reversão é revert da U7). Catálogo = `catalogFor(grant)` (critério 6).
- `src/tools/adapters/callMcp.ts`: único lugar que invoca o `callTool` do McpManager.
  Usado pelo executor, pelo caminho compatível do Orchestrator e pelo publishToCard.
- `command-registry`: `runStage` liga `toolRuntime: true`.
- `scripts/check-tool-runtime.mjs` (5 ok) ligado ao `check:all`.

## Critério 1
Busca estática: nenhum `.callTool(` fora de `src/tools/adapters/` (e os primitivos
``McpClient`/`McpManager`). Mutante que adiciona `mcp.callTool(` em outro arquivo reprova.
