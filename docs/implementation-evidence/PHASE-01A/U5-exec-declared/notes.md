# U5 (PHASE-01A) — notas

## Verificado
- `execSafe('node -e 1')`, `execSafe('docker ps')`, `execSafe('python3 -c 1')`
  lançam (genéricos removidos da whitelist).
- `execSafe('git --version')` roda; `declared: {argv}` roda.
- `timeoutMs` mata (SIGKILL); `clipped` corta; `;` não encadeia.
- Permanece 1 `@legacy` AUD-019: ambiente completo herdado (a integração do
  CredentialBroker no execSafe é a U4/1A; aqui só o comando declarado entra).

## NÃO VERIFICADO
- A resolução automática `declared: 'test'|'lint'` a partir do
  `security.commands` do contrato (o chamador monta `argv`) não foi ligada nos
  call sites (QALoop/verify/fix): o `execSafe` aceita o argv resolvido. O wiring
  dos chamadores ao contrato fica como aceite do gate.
- `git` ainda permite subcomandos além de leitura (a spec U5 pede `git` restrito
  a subcomandos fixos de leitura + `checkout -b`): reduzido nesta unidade só o
  genérico `docker`/`node`/`python` (H11). O `git` por subcomando fica para o gate.
