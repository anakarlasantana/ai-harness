# U3 (PHASE-01A) — notas

## Verificado
- `isToolApproved`: servidor sem `autoApprove` NEGA ferramenta não-read (update_x);
  heurística `get_/list_/search_/read` (read) continua aprovando.
- `resolveServerForTool`: nome desconhecido devolve `undefined` (sem queda no 1º).
- `executeOne`: `undefined` → `TOOL_BLOCKED` com `unknown_tool`.
- 2 `@legacy` AUD-008 invertidos (check-mcp-runtime); `harness.*` (nativa) segue
  aprovado (o @legacy do orchestrator-core permanece válido, pois é nativa).

## NÃO VERIFICADO
- A lista de ferramentas Playwright (H4, D5) e o deny de browser_run_code_unsafe/
  browser_evaluate/browser_file_upload no contrato do IN são "mudanças no alvo"
  (context.json do IN) — fora do repositório do harness, com backup e diff
  aprovado pelo responsável. Não aplicadas aqui.
- O `effect`/`args` declarados no contrato (interact/write-remote + validação de
  URL por regex) não foram implementados nesta unidade: a U3 entregou a negação
  por padrão (isToolApproved + unknown_tool). O `ToolPermissionEngine` completo
  é a Fase 2.
- O timeout por chamada e o `isError` viram falha ficam na Fase 2 (ToolExecutor).
