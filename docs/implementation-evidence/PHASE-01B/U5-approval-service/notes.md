# U5 (PHASE-01B) — nocas do núcleo

## Verificado (ssh-keygen 9.x com -Y sign/verify, ed25519)
- initKeys gera chave + allowed_signers.
- APV-01: assinatura válida → verify ok.
- APV-02: spec sem registro assinado → recusa (frontmatter forjado não basta).
- APV-04: criteriaSha diferente → recusa.
- APV-05: expirado → recusa.
- APV-07: revogado → recusa (antes revogar libera).
- APV-09: sign recusa dentro do sandbox (HARNESS_SANDBOX=1).

## NÃO VERIFICADO (continuação da U5)
- `CodeGateCheck` ainda decide pelo frontmatter; a troca para exigir
  `ApprovalService.verify(...)` válido (inverter o `legacy AUD-001` do
  check-approval-legacy) NÃO foi feita nesta entrega.
- CLI `ai ops approval init|grant|revoke|list` (e glossário) e o wiring de
  `spec-commands`/`plan-commands` (+ AuthorizationFile escopos assinados) ficam
  para a continuação da U5.
- APV-03 (outra spec/alvo), APV-06 (nonce oneShot reusado), APV-08 (chave fora
  do allowed_signers), APV-10 (TTY fabricado) não testados nesta rodada.

## Integracao no gate + CLI (continuacao)
- Verificado: CodeGateCheck G1 exige registro assinado; T-GAP-14 invertido
  (frontmatter forjado recusa); check-spec cria o registro assinado (temp HOME).
- CLI ai ops approval init|grant|revoke|list criado; glossario atualizado (check-cli ok, 71 comandos).
- NAO VERIFICADO: wiring de spec-commands/plan-commands (o `ai spec approve` ainda
  nao chama ApprovalService.sign automaticamente); AuthorizationFile escopos assinados;
  APV-03/06/08/10/11.

## Wiring do approve (continuacao)
- `ai spec approve` (terminal humano; sem --por) agora chama ApprovalService.sign
  para o sha dos criterios — o fluxo de ponta a ponta fica: approve(TTY) -> registro
  assinado -> CodeGateCheck G1 exige/aceita.
- `--por` (declarado) e `--auto` NAO assinam (nao sao terminal humano).
- NAO VERIFICADO: teste TTY automatizado do approve (o caminho TTY do askDecision nao
  e exercitado por um check); plan approve ainda nao assina (G2 segue por frontmatter).
