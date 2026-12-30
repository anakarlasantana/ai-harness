# 6.4 — tentativa de benchmark real (30/12/2026)

## O que foi feito
- Clone isolado de `sin.frontend` em `/tmp/bench64/repo` (o IN **não** foi tocado).
- Contrato copiado do IN com `workspaceRoot` apontando para o clone; `provider: openai`.
- Spec `71354` (aprovada) copiada; G1/G2 assinados no clone (`ApprovalService` + `HARNESS_HOME` isolado).
- `ai build code 71354 --spec 71354 --model deepseek-flash` com
  `HARNESS_PROVIDER=openai HARNESS_BASE_URL=https://api.deepseek.com/v1` e a chave
  `openAiApiKey` do Cline (a `deepSeekApiKey` está **inválida**: 401).

## Resultado (o que aconteceu de verdade)
- A chave e o endpoint funcionam (o `curl` devolve `tool_calls` no formato OpenAI).
- A execução rodou 8 iterações / 13 tool calls, **teto atingido**, `0 arquivo(s) no diff`.
- Motivo: o contrato do IN declara MCP `azure-devops`, `figma`, `playwright` — 
  o `azure-devops` deu **Unauthorized** (o `CredentialBroker` isola o ambiente; o `az`
  funciona fora do harness) e o `figma` idem; o modelo ficou preso nesses MCP.

## Por que o D11 real não fechou hoje
1. **Kiro sem quota** ("Monthly request limit reached", reseta 01/01).
2. **Deepseek**: chave `deepSeekApiKey` inválida (401); a `openAiApiKey` funciona, mas
   o harness usa o contrato do IN (MCP azure-devops/figma) que exige credencial do
   alvo — e o CredentialBroker da 1A bloqueia a passagem desse ambiente (por desenho).
3. Sem os MCP do alvo, o fluxo não tem `read/write` de arquivo e não produz diff.

## O que falta para fechar o 6.4
- Kiro com quota (01/01) **ou** um contrato de benchmark sem os MCP que exigem
  credencial (mantendo `security` e verificadores) — mas isso **não** é "o mesmo contrato
  do alvo" que o protocolo D11 pede.
- Alternativa: credenciar o `azure-devops` para o CredentialBroker (o alvo declarar
  `security.credentials` para o MCP) — mudança no contrato do IN, decisão sua.
