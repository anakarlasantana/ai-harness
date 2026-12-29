# PHASE-01A: Security Core inicial

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-00 `PASSED`.
- **Perguntas bloqueantes:** H3 (U1), H4 (U3), H10 (U9), H11 (U5), H12 (U8), H13 (parte do alvo na U3).
- **Libera:** PHASE-01B e PHASE-01C.

## 3.1 Objetivo

Fechar os achados que **não dependem do sandbox** e criar o núcleo mínimo do Security Core. Ao final:

- nenhum escopo operacional nasce de uma spec aprovada;
- ferramenta MCP fora da política não executa, nem com o nome correto;
- o `execSafe` só roda comandos declarados pelo alvo;
- nenhum subprocesso herda o ambiente inteiro;
- os guards bloqueiam ao falhar nas classes críticas;
- segredos não aparecem em logs;
- existe uma trilha de auditoria separada do monitor.

## 3.2 Contexto atual

| Achado | Severidade | Onde | Comportamento atual (fixado como `@legacy` na PHASE-00) |
| :--- | :--- | :--- | :--- |
| AUD-003 | CRÍTICO | `src/audit/AuthorizationFile.ts:111-113`; chamador `src/cli/audit-commands.ts:2427-2431` | `specApproved` concede qualquer escopo; `scripts/check-autonomy.mjs` afirma isso |
| AUD-008 | ALTO | `src/mcp/McpRegistry.ts:150-153,169-171`; `src/engine/Orchestrator.ts:96-105,248-299` | Servidor sem `autoApprove` libera tudo que não seja destrutivo pelo nome; queda no 1º servidor; `mcpTools` só filtra o catálogo |
| D5 (alvo) | — | `IN/.harness/context.json:727,735`; `~/.kiro/settings/mcp.json` | `playwright` sem versão e sem `autoApprove`; `mcpTools.e2e` com nomes inexistentes |
| AUD-009 (reclassificado ALTO) | ALTO | `src/engine/CommandRunner.ts:23-48` | `docker`, `node`, `python`, `git` na whitelist; usuário no grupo `docker` |
| AUD-006 | ALTO | `McpClient.ts:49`, `KiroProvider.ts:179`, `CommandRunner.ts:75` | `...process.env` |
| AUD-017 | MÉDIO | `HarnessHook.ts:379-380`, `HookSync.ts:131-136`, `IN/.kiro/hooks/guard.sh:57` | Falha aberta |
| AUD-015 | BAIXO | `HarnessHook.ts` (`error`), `Orchestrator.ts` (`thought`) | Sem redação |
| AUD-013, AUD-014 | MÉDIO | `core/ExecutionRecord.ts`, `core/AgentEvent.ts:295-306` | Sem argumentos e resultados; corte em 5000 linhas |
| AUD-012 / D12 | MÉDIO | `src/context/KiroAgentSync.ts:72-86`; `IN/.kiro/agents/*.json` (25/27 com `shell`) | Revisores com shell |
| D4 | — | `KiroProvider.ts:60` (`KIRO_CLI_BIN`) | Binário trocável sem registro |
| AUD-010 (parte) | ALTO | `package-lock.json` | `cross-spawn` 7.0.6, `hono` 4.13.17, SDK MCP 1.32.2 |
| AUD-022 | MÉDIO | `IN/.kiro/hooks/autorizacao.sh` | Texto colado autoriza; prazo único |

## 3.3 Escopo

**Será implementado:** as unidades U1–U10 abaixo.

**Pode ser refatorado:**
- a assinatura de `execSafe` (opções), `McpClient` (env), `McpRegistry.isToolApproved` e `Orchestrator.executeOne`;
- o schema do contrato do alvo (`LocalContextLoader`, `AuditContract`), com campos novos opcionais.

**Não será alterado:**
- o fluxo de aprovação de spec (fica para a 1B);
- o sandbox (1B);
- o Tool Runtime completo (Fase 2);
- `zod` e `openai` (1C).

**Etapas futuras:**
- a contenção de AUD-004/005/023 (1B);
- a aprovação não forjável AUD-001/002 (1B);
- o envelope de dado não confiável AUD-007 (Fase 2).

## 3.4 Arquitetura proposta

Novo pacote `src/security/` com quatro arquivos:

| Componente | Interface | Uso nesta fase |
| :--- | :--- | :--- |
| `PolicyStore.ts` | `loadPolicy(cwd): SecurityPolicy` (zod `.strict()`; campos `commands`, `credentials`, `tools`, `failMode`, `audit`) | Fonte única de política para U3–U7 |
| `CredentialBroker.ts` | `envFor(consumer: {kind:'mcp'\|'exec'\|'provider', name}): Record<string,string>` | `McpClient`, `execSafe`, `KiroProvider` |
| `Redactor.ts` | `redact(text): string` (padrões: `sk-…`, `ghp_…`, `github_pat_…`, JWT, `Bearer …`, `AKIA…`, `xox[abp]-…`, `password=`/`token=` em URL e query, valores de variáveis marcadas como segredo no `CredentialBroker`) | `AuditLog`, `EventBus`, `HarnessHook`, `Orchestrator.trace` |
| `AuditLog.ts` | `append(entry)` com `prevHash` encadeado; `verify(file)`; rotação diária em `<HARNESS_HOME>/audit/<projeto>/<AAAA-MM-DD>.jsonl` | Ferramentas MCP, `execSafe`, decisões do guard, concessões de autorização |

**Contrato do alvo** (todos os campos são opcionais; a ausência mantém o comportamento seguro novo):

```jsonc
"security": {
  "commands": { "test": ["npx","vitest","run","--config","./vitest.config.mts"], "lint": ["npx","eslint","{files}"] },
  "credentials": { "mcp:azure-devops": ["AZURE_DEVOPS_PAT","AZURE_DEVOPS_ORG_URL"], "exec:*": [], "provider:kiro": [] },
  "baseEnv": ["PATH","HOME","LANG","LC_ALL","TERM","NODE_OPTIONS?"],
  "failMode": { "remote-write": "closed", "destructive": "closed", "exec": "closed", "read": "open" },
  "trustedBinaries": { "kiro": ["~/.local/bin/kiro-cli"] }
},
"mcpServers": { "playwright": { "command": "npx", "args": ["-y","@playwright/mcp@0.0.88"],
  "tools": { "browser_snapshot": "read", "browser_navigate": { "effect": "interact", "args": { "url": "^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?/" } },
             "browser_run_code_unsafe": "deny", "browser_evaluate": "deny", "browser_file_upload": "deny" } } }
```

**Decisão de ferramenta MCP no `executeOne`**, nesta ordem, com falha fechada:

1. `ToolRouter` (mínimo): o nome precisa resolver para um servidor **existente**; sem queda no 1º servidor.
2. A ferramenta precisa estar no catálogo **entregue a esta execução** (o mesmo filtro `mcpTools` aplicado ao catálogo é conferido na chamada).
3. `effect` declarado: `deny` nega; `read` libera; `interact`, `write-local` e `write-remote` exigem o escopo correspondente (arquivo de autorização da frase). Sem declaração, valem a lista `autoApprove` e a heurística `get_/list_/search_` = `read`. Qualquer outra coisa é **negada** (inverte `McpRegistry.ts:150-153`).
4. Os argumentos com regra (`args`) são validados por regex. Se falharem, a chamada é negada.
5. O resultado com `isError: true` vira falha (inverte o `@legacy`).
6. Toda decisão vai ao `AuditLog`.

## 3.5 Plano de implementação

| U | Objetivo | Arquivos | Mudanças | Depende | Riscos | Testes |
|---|---|---|---|---|---|---|
| U1 | Remover a concessão por spec aprovada (D3, AUD-003) | `src/audit/AuthorizationFile.ts`, `scripts/check-autonomy.mjs`, `scripts/check-approval-legacy.mjs` | Remover as linhas 111-113; se H3 = sim, aceitar só `approval.grantsScopes` explícito e registrado | H3 | O `--publicar-card` passa a exigir a frase (aceito: 0 publicações no IN) | Inverter o caso "spec aprovada → remote-write" e o `legacy('AUD-003')`; novo: `--publicar-card` sem frase registra pendência e o `FakeMcpServer` confirma que não recebeu chamada |
| U2 | `PolicyStore`, `Redactor`, `AuditLog` | `src/security/*.ts`, `src/context/LocalContextLoader.ts` | Schema `security`; redação; log encadeado | — | Campo novo quebrar contrato existente | `check-security-policy.mjs` (contrato do IN em leitura passa; campo desconhecido reprova); `check-redactor.mjs` (cada padrão; mutante sem padrão reprova); `check-audit-log.mjs` (encadeamento; linha removida detectada; rotação) |
| U3 | MCP com negação por padrão aplicada na execução (D5, AUD-008) | `src/mcp/McpRegistry.ts`, `src/engine/Orchestrator.ts` (`executeOne`), `src/mcp/McpClient.ts` (timeout por chamada; `isError`) | Ordem da seção 3.4; timeout padrão por chamada (política); sem queda no 1º servidor | U2, H4 | Etapas que dependiam da política permissiva param de funcionar no plano interno | `check-mcp-policy.mjs`: ver 3.6; inverter `legacy` do `check-mcp-runtime` e do `check-orchestrator-core` |
| U4 | `CredentialBroker` (AUD-006) | `src/security/CredentialBroker.ts`, `McpClient.ts`, `CommandRunner.ts`, `KiroProvider.ts` | Montagem do ambiente por consumidor; `baseEnv` mínimo | U2 | O `kiro-cli` precisa de variáveis desconhecidas para o SSO **[HIPÓTESE]** → `provider:kiro` declarável; padrão = `baseEnv` | `FakeMcpServer.printEnv` só mostra o declarado; `FakeKiroCli` recebe só o declarado; inverter `legacy('AUD-006')` |
| U5 | Comandos declarados no `execSafe` (D12 interno, AUD-009) | `src/engine/CommandRunner.ts` e chamadores (`QALoop`, `fix-commands`, `verify-commands`, `E2ERunner`, `FastCheck`) | `execSafe` aceita `{ declared: 'test'\|'lint'\|…, args }` resolvido do contrato; `git` vira lista de subcomandos fixos de leitura (`status`, `diff`, `rev-parse`, `log`, `worktree list`) + `checkout -b` só para `fix`; remover `docker`, `node`, `python` genéricos | U2, H11 | (1) Alvos sem `security.commands` perdem lint e test. Na transição, os `stack.lintCmd`/`testCmd` detectados pelo `StackDetector` contam como "declarados implícitos", registrados no `AuditLog` com aviso. (2) O `E2ERunner` usa `docker compose logs` para o digest (comentário em `CommandRunner.ts:45-46`). Esse comando passa a existir só como comando **declarado pelo alvo** (`security.commands.e2eLogs`, com `argv` fixo), nunca pela raiz `docker` genérica | `check-exec-safe` invertido: `node -e`, `docker run`, `python -c` recusados; comando declarado roda; `git push` recusado |
| U6 | `failMode` (AUD-017) | `src/hooks/HarnessHook.ts`, `src/context/HookSync.ts` (`renderHookScript`) | Contrato inválido + classe crítica → `block`; timeout do adaptador (15 s) → exit 2 se a classe da chamada for crítica (o adaptador recebe a classe já calculada pelo `ShellCommandClass`/`normalizeGuardCall`, sem chamar o `ai`) | U2 | Bloqueio indevido durante falha de infraestrutura | `check-hook-adapter-timeout` invertido para classe crítica; leitura segue com exit 0 |
| U7 | Redação e auditoria nos pontos existentes (AUD-013/014/015) | `HarnessHook.ts`, `Orchestrator.ts`, `core/AgentEvent.ts` (só redação; o corte do monitor fica), `CommandGuard.ts` (`logGuardVerdict` também no `AuditLog`) | Chamada de ferramenta: `toolId`, hash e tamanho dos argumentos e do resultado, decisão, regra, duração, `agentId`/`parentId` | U2 | Volume de log | `check-audit-log`: uma execução com o `FakeProvider` e 3 ferramentas é reconstruída do log; segredo fictício em erro do provedor não aparece em nenhum arquivo do `HARNESS_HOME` |
| U8 | `KIRO_CLI_BIN` restrito e auditado (D4, H12) | `src/providers/KiroProvider.ts` | Aceita só caminho em `security.trustedBinaries.kiro` ou o padrão encontrado no `PATH`; caso contrário, recusa; registro no `AuditLog`; execução marcada `untrustedProvider` → os gates de julgamento (`review-gate`, `audit --agentes`) recusam relatório dessa execução | U2, H12 | Instalações com caminho próprio | `check-kiro-provider`: binário fora da lista recusado; binário da lista aceito; relatório marcado não passa no `review-gate` |
| U9 | Revisores do chat sem `shell` (D12 chat, parte 1; AUD-012) | `src/context/KiroAgentSync.ts` (`TOOLS_BY_STAGE` + especialistas), `ClineAgentSync.ts` (equivalente) | Os agentes de H10 sem `shell`; o resto inalterado | H10 | O revisor que usava `grep` perde capacidade → `read` cobre leitura de arquivo | `check-kiro-agents` ampliado: os agentes de H10 não têm `shell`; o mutante que devolve `shell` reprova |
| U10 | Dependências sem versão maior (D6 passo 1, AUD-010) | `package-lock.json`, `package.json` (só se a faixa precisar) | `cross-spawn` ≥7.1.2, `hono` ≥4.13.26, `@modelcontextprotocol/sdk` 1.32.3 | — | Mudança transitiva | `npm audit --omit=dev`: 0 crítico; `check-mcp-runtime` e todos os checks verdes |

**Mudanças no alvo IN** (fora do repositório do harness, com backup e diff aprovado pelo responsável):
- `context.json`: `mcpServers.playwright` com versão fixa e `tools` (H4); `mcpTools.e2e` corrigido para `playwright.browser_navigate`, `playwright.browser_take_screenshot` e os demais da lista; `security.commands` e `security.credentials`.
- `~/.kiro/settings/mcp.json` do usuário (H13): versão fixa e retirada de `browser_evaluate` do `autoApprove`. Só com autorização explícita, porque é um arquivo pessoal.
- `ai ops kiro sync-agents --emit` depois da U9.
- **AUD-022** (autorização do chat do IN): continua a fase 2 do IN já combinada: medir o `command-guard.log`, depois trocar o `autorizacao.sh` pelo `PromptAuthorization`. Nesta etapa só se registra o estado da medição. A troca é decisão do responsável e não faz parte do gate.

## 3.6 Estratégia de testes

| Check | Positivo | Negativo | Contorno (ambiente isolado) | Regressão |
| :--- | :--- | :--- | :--- | :--- |
| `check-mcp-policy` | Ferramenta `read` da lista executa; `interact` com escopo executa | Ferramenta fora do catálogo da etapa, mesmo com o nome certo → `TOOL_BLOCKED`, e o `FakeMcpServer` não registra a chamada; servidor desconhecido → erro; `deny` (`browser_run_code_unsafe`) negado sempre; `url` fora do padrão negada | Nome `servidorA__ferramentaDeB`; `server.tool` com ponto duplo; ferramenta nova via `list_changed` (servidor falso muda a lista) não executa sem declaração | Todos os checks de fan-out com ferramentas |
| `check-exec-safe` | `declared:test` roda | `node -e`, `python -c`, `docker run -v /:/h`, `git push`, `git -c core.sshCommand=…` recusados | `npm exec -- node -e …` e `npx node -e …` recusados (o `npx`/`npm` só com subcomando declarado); `./node_modules/.bin/…` fora da lista recusado | `QALoop`, `verify ready`, `fix --verificar` com fixture |
| `check-credential-broker` | Variável declarada presente no filho | `FAKE_SECRET` ausente em MCP, `exec` e Kiro falsos | Filho lendo `/proc/<ppid>/environ`: **não contido nesta fase** (registrado como risco residual até a 1B) | `check-hooks`, `check-kiro-provider` |
| `check-redactor` | Texto comum preservado | Cada padrão de segredo redigido | Segredo dividido por quebra de linha; segredo em URL com `%2F` | `check-agent-event`, `check-monitor-fidelity` |
| `check-audit-log` | Cadeia válida | Linha removida, alterada ou reordenada detectada | Regravar a cadeia inteira com hashes novos é detectável só com âncora externa (limite documentado no relatório) | — |
| `check-autonomy` | Frase "autorizo a escrita" concede `remote-write` | Spec aprovada não concede | Spec aprovada + `--authorized remote-write` sem TTY não concede | `check-authorization`, `check-prompt-authorization` |
| `check-hook-adapter-timeout` | Leitura com `ai` lento → exit 0 | Escrita remota com `ai` lento → exit 2 | `ai` ausente do PATH → exit 2 para classe crítica | `check-hooks` |
| `check-security-bypass` (novo agregador, fora do `check`; AUD-020) | — | — | Executa os casos de contorno de todos os checks acima num `HARNESS_HOME` e `HOME` temporários | Roda em cada gate |

## 3.7 Critérios de aceite

1. Com uma spec aprovada e sem frase, `resolveAuthorization({scope:'remote-write', specApproved:true, isTTY:false})` retorna `ausente`.
2. Uma ferramenta MCP não presente no catálogo da etapa não chega ao servidor: o log do `FakeMcpServer` está vazio para ela, e o `AuditLog` mostra `deny`.
3. Nome sem servidor correspondente gera o erro `unknown_tool`. O `resolveServerForTool` não devolve o 1º servidor.
4. `browser_run_code_unsafe`, `browser_evaluate` e `browser_file_upload` são negados em todas as etapas no contrato de teste e no do IN.
5. `execSafe('node -e 1')`, `execSafe('docker ps')` e `execSafe('python3 -c 1')` lançam erro; `execSafe({declared:'test'})` roda o comando do contrato.
6. O processo filho de MCP, de `exec` e do Kiro falso não recebe `FAKE_SECRET` quando ele não está declarado.
7. Com o contrato inválido, uma chamada de escrita remota é bloqueada (exit 2) e uma leitura passa.
8. Nenhuma string que case com os padrões do `Redactor` aparece em `events.jsonl`, `AuditLog`, `command-guard.log` ou nos traces da tarefa após o cenário de teste com segredo fictício.
9. `ai ops audit verify` (comando novo, no glossário) reprova o log com linha removida.
10. Os agentes de H10, gerados para o IN, não têm `shell`.
11. `KIRO_CLI_BIN` fora da lista é recusado, e um relatório produzido por binário não confiável não passa no `review-gate`.
12. `npm audit --omit=dev` sem crítico. Os altos restantes (`zod`/`openai`) ficam registrados com prazo na 1C.
13. Todas as asserções `legacy` de AUD-003, 006, 008 e 009 e da falha aberta estão invertidas.
14. No IN, depois de aplicar o contrato, `ai ops umbrella check` passa e o e2e interno lista as ferramentas do Playwright da lista: o `--dry-run` mostra o catálogo com os nomes `browser_*`.

## 3.8 Evidências

- Saída de todos os checks novos e invertidos; `mutants.txt`.
- `npm audit` antes e depois (contagens).
- Diff do `context.json` do IN aprovado e o backup criado.
- Saída do `ai ops umbrella check` no IN.
- `ai ops audit verify` em log íntegro e em log adulterado.
- `gate.md`.

## 3.9 Rollback

- Por unidade: `git revert`.
- **Operacional:**
  - `security.failMode` volta a `open` por classe;
  - `mcpServers.<srv>.policy: "legacy"` (bandeira temporária, só nesta fase, removida na Fase 2) reativa a política anterior **com aviso no `AuditLog`**;
  - `security.commands.legacyWhitelist: true` (bandeira temporária) reativa a whitelist antiga sem `docker`. O `docker` nunca volta.
- **Alvo IN:** restaurar o `context.json.bak-01a-<data>` e reexecutar `ai ops kiro sync-agents --emit`.
- **Dependências:** restaurar o `package-lock.json` anterior e rodar `npm ci`.

## 3.10 Gate de conclusão

- [ ] H3, H4, H10, H11, H12 e H13 respondidas e registradas.
- [ ] Critérios 1–14 com evidência.
- [ ] `npm run check`, `typecheck`, `build`, `check:mutation` e `check:security-bypass` com EXIT 0.
- [ ] Riscos residuais registrados no progresso: leitura de `/proc/<pid>/environ` por processo do mesmo usuário (fechado na 1B); `npm test` declarado executando código do repositório (contido na 1B).
- [ ] Aprovação humana registrada.
