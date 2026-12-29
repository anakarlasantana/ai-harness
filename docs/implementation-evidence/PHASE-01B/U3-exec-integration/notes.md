# U3 (PHASE-01B) — notas

## Verificado
- `security.sandbox.mode` adicionado ao schema (LocalContextLoader).
- `execSafe` em `enforce` roda via bwrap (`exec`, `writable:[cwd]`) e NÃO lê o
  `$HOME` real (`cat ~/.ssh/id_fake` falha).
- Default `none` (ou ausente) mantém o spawn direto — nenhum check existente mudou.

## NÃO VERIFICADO
- A integração do **MCP** (`McpClient` via bwrap, perfis `mcp-local`/`mcp-net`) não
  foi feita: a U3 cobre o `exec` (execSafe). O `McpClient` (transporte stdio com
  `command=bwrap`) fica para a sequência da U3 (McpClient/E2ERunner/FastCheck).
- `mode: warn` (aviso) e `mode: none` declarado "com aviso em todo evento" (spec)
  não emitem aviso ainda — só o `enforce` tem efeito.
- T-SBX-04 (pids netos) não executado.
