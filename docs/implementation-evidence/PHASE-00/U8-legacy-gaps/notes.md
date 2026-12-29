# U8 — notas

## Verificado
- `check-hook-adapter-timeout` (2 @legacy): adaptador gera `spawnSync` com
  `timeout: 15000`, mas sai 0 quando `r.status === null` (CLI falhou/timeout) e
  não tem tratamento de `r.error`/ETIMEDOUT.
- `check-approval-legacy` (3 @legacy): frontmatter forjado libera G1;
  `specApproved` concede `remote-write`; guarda libera com TTY sem marca.

## NÃO VERIFICADO
- A execução real de `script(1)` rodando `ai spec approve` (integração ponta a
  ponta do T-GAP-16) NÃO foi feita: caracterizamos a GUARDA (isTTY + sem marca),
  que é o vetor explorado, mas não o `script(1)` em si. Se `script` não está
  instalado, o check marca SKIP (não falso positivo).
- O timeout de 15 s real (dormir >15 s) NÃO foi esperado no teste: o `@legacy`
  é provado via `status === null` (falha de spawn), que é o mesmo código de
  saída 0 que o timeout produz, sem esperar 15 s.
- Nenhuma mutação negativa foi aplicada nestes 2 checks além dos `@legacy` (a
  inversão é a evidência da correção, na fase corretiva — D2/1B).
