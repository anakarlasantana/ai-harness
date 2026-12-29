# U6 (PHASE-01A) — notas

## Verificado
- Adaptador: falha/timeout do `ai` + chamada de ESCRITA → exit 2 (fail-closed).
- Leitura com falha do `ai` → exit 0 (fail-open tolerado).
- 2 `@legacy` AUD-017 invertidos no `check-hook-adapter-timeout`.

## NÃO VERIFICADO
- O `failMode` completo do contrato (`security.failMode` por classe, ex.:
  `remote-write: closed`, `read: open`) não foi ligado ao hook/guard:
  esta unidade entregou o fail-closed do ADAPTADOR (timeout/falha), que é o
  AUD-017 concreto. A ligação geral do `failMode` ao CommandGuard/FlowPolicy
  fica como aceite do gate.
- O "contrato inválido + classe crítica → block" (spec 3.7.7) não tem teste
  explícito aqui; o PolicyStore (U2) já reporta problems e o failModeFor
  default closed. A integração no hook fica no gate.
