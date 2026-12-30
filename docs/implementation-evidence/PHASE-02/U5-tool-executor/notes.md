# PHASE-02 U5 — ToolExecutor + adaptadores

## Entregue
- `src/tools/ToolExecutor.ts`: caminho único — rotear → permissão → argumentos →
  adaptador → normalização (`isError` → `tool_error`; `invalid_result`) → teto de
  resultado (corta com `<<<TRUNCADO n bytes de m>>>` e guarda `resultHash` do original)
  → envelope (U6) → auditoria. `catalogFor(grant)` devolve a mesma lista para qualquer
  provedor (critério 6).
- `src/tools/adapters/McpAdapter.ts`: o único código que chama `callTool` de um
  servidor MCP; sobe sob demanda; cache do catálogo; timeout próprio com descarte do
  cliente (T-05: a próxima chamada reconecta — e não segura socket).
- `CliAdapter` (execSafe com argv fixo, sem shell — T-18), `HttpAdapter`
  (`allowed(target, host)` — T-19), `NativeAdapter` (in-process).
- `scripts/check-tool-executor.mjs` (18 ok, ~3s) ligado ao `check:all`.

## Casos cobertos
T-05 (timeout), T-08 (truncado + hash), T-09 (denied + log vazio), T-12 (isError),
T-13 (sob demanda + sem pid), T-16 (envelope no texto + chamada injetada denied),
T-18 (argumento injetado vira literal), T-19 (host não declarado).

## Correção de vazamento
Um `callTool` estourado por timeout deixava sockets pendentes no SDK e o processo
não saía. O adaptador passou a gerir o timeout e descartar o cliente (`drop`) — o
check caiu de "não termina" para ~3s.
