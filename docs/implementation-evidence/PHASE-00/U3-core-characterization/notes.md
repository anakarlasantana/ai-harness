# U3 — notas

## Verificado
- 6 checks de caracterização do núcleo passam (comportamento atual fixado):
  orchestrator-core, retry-policy, exec-safe, mcp-runtime, execution-memory, qa-loop.
- Comportamentos `@legacy` fixados (a fase corretiva inverte): exec-safe herda
  ambiente completo (FAKE_SECRET vaza), aceita `node -e` e `docker`; mcp-runtime
  aprova `update_x` sem autoApprove e cai no 1º servidor para nome desconhecido;
  orchestrator executa tool fora da whitelist sem `mcpTools`.
- 6/6 mutações negativas reprovam os checks correspondentes.
- `npm run check` completo: 80 `tudo ok`, 0 falhas.

## NÃO VERIFICADO
- O check-orchestrator-core não exercita explicitamente o `@legacy` "isError do
  MCP conta como sucesso" (o `@legacy` listado na spec 3.6 foi coberto
  parcialmente via "tool fora da whitelist"; o caso `isError` do `McpClient`
  já é coberto pelo check-fakes/check-mcp-runtime). Fica acertado que a
  asserção futura de inversão do `isError` cabe à Fase 01A.
- A cobertura por linha (catraca) é U5; não medida aqui.
- A contagem "vinte e sete `tudo ok`" do AGENTS.md continua divergente (registrado).
