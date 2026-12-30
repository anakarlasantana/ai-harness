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

## Continuação (30/12, 16:20)
- Causa do Azure Unauthorized **achada**: o contrato do IN declarava `azure-devops` sem
  `AZURE_DEVOPS_AUTH_METHOD: "azure-identity"` (o `~/.kiro/settings/mcp.json` tem).
  Adicionado ao `.harness/context.json` do IN (backup `.bak-bench64`) → o MCP azure sobe.
  Só o `figma` segue Unauthorized (sem token) — normal.
- **Novo achado (arquitetural)**: no plano interno (`ai build code`) as únicas ferramentas
  nativas são `repo_map` e `tools_search`. Não existe ferramenta nativa de read/write de
  arquivo — quem escreve código é o **chat** (Kiro/Cline) com as ferramentas do provedor.
  Por isso o run deu `0 arquivo(s) no diff` mesmo com 14 tool calls (modelo preso nas MCP).
- Portanto o **fluxo novo** do D11 (`ai run start --supervisor auto`) precisa delegar ao
  **chat** — que é o que a sua instrução aponta: **rode o D no Cline com deepseek**
  (o `ClineAgentSync`/`ai ops cline sync-agents` configura os agentes do Cline no alvo).

## Estado
- Deepseek funciona (openai-compatible, `deepseek-flash`), Cline CLI funciona com a
  `openAiApiKey` (a `deepSeekApiKey` está inválida, 401).
- Kiro sem quota até 01/01.
- O 6.4 real não fechou: falta executar o fluxo pelo **Cline (deepseek)**.
