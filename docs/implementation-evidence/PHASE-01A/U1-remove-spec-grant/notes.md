# U1 (PHASE-01A) — notas

## Verificado
- `resolveAuthorization({scope:'remote-write', specApproved:true})` agora retorna
  `{ scopes: [], source: 'ausente' }` (não `spec-aprovada` + `remote-write`).
- O `@legacy('AUD-009')` foi invertido para `ok` no `check-approval-legacy`.
- `specApproved` mantido na assinatura (compatibilidade com o chamador
  `audit-commands.ts:2431`), mas ignorado na decisão.

## NÃO VERIFICADO
- Os demais `@legacy` (T-GAP-14 frontmatter forjado, T-GAP-16 TTY) permanecem:
  são a 1B (assinatura D2), fora do escopo da U1.
- A mudança no `audit-commands.ts` (`--autonomous --publicar-card`) não foi
  reescrita: ela já passava `specApproved`, que agora é ignorado — o caminho
  passa a exigir a frase (comportamento desejado), mas o teste de ponta do
  `--publicar-card` fica como aceite do gate.
