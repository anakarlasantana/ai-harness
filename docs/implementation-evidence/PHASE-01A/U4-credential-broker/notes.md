# U4 (PHASE-01A) — notas

## Verificado
- `CredentialBroker.envFor` monta o ambiente mínimo: `baseEnv` (default PATH/HOME/
  LANG/LC_ALL/TERM) + credenciais declaradas por consumidor (`mcp:<name>`,
  `exec:<name>`, `exec:*`, `provider:kiro`).
- `FAKE_SECRET` (não declarada) nunca entra no filho — negação por padrão.
- Curinga `exec:*` e específico `exec:<name>` (específico vence, não soma).
- Sufixo `?` do `baseEnv` (ex.: `NODE_OPTIONS?`) é removido do nome real.
- Mutação negativa reprova.

## NÃO VERIFICADO
- A integração nos 3 pontos de spawn (`McpClient.ts:48`, `KiroProvider.ts:179`,
  `CommandRunner.ts:75`) que ainda fazem `...process.env` NÃO foi feita nesta
  unidade: ela pertence às unidades que invertem o `@legacy` do AUD-006 nos seus
  pontos específicos — U3 (MCP, `FakeMcpServer.printEnv`), U5 (exec,
  `check-exec-safe` invertido) e U8 (Kiro, `FakeKiroCli`). O componente nasce
  aqui e será consumido lá.
- O contorno "filho lendo /proc/<ppid>/environ" não é contido nesta fase
  (registrado como risco residual até a 1B, conforme spec).
