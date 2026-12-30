# AUD-002 fechado — TTY fabricado (script(1))

## O que era
`environmentGuards` só olhava `process.stdin.isTTY` + marcas de ambiente. O `script(1)`
cria um pseudo-TTY → a guarda liberava → `ai spec approve` assinava o registro Ed25519
(G1) sem um humano.

## Correção
- `src/spec/HumanApproval.ts`: `ancestralScript()` percorre a cadeia de pais
  (`/proc/<pid>/cmdline` + `stat`) e detecta um processo `script`; com `isTTY=true` e
  `script` na cadeia, a guarda recusa (`motivo: TTY fabricado (script(1)) …`).
- `check-approval-legacy.mjs`: T-GAP-16 **invertido** — roda um filho sob `script -qec`
  que chama `environmentGuards({isTTY:true})` e exige recusa; e confirma que um TTY
  real (sem `script` na cadeia) continua liberando.
- Mutação: desligar o check → o teste AUD-002 reprova (exit 1).

## Resultado
`check-approval-legacy` verde (4 ok, 0 `@legacy`); `npm run check` 131 `tudo ok`.
