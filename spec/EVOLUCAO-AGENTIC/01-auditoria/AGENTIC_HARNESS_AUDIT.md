# AGENTIC HARNESS — Auditoria de Segurança e Confiabilidade

- **Objeto:** `ai-harness` em `/home/sn-387116/Documents/ai-harness`, commit `2906edb` (branch `main`), aplicado ao alvo `/home/sn-387116/Documents/IN`.
- **Data:** 29/12/2026.
- **Modo:** somente leitura. A única alteração no projeto é este arquivo. Os testes empíricos rodaram em diretórios temporários (`/tmp`), que foram apagados.
- **Conflito de interesse:** o `CommandGuard`, o `PromptAuthorization`, a paridade de hooks Kiro/Claude e o `flow.guard` do IN foram escritos pelo mesmo agente nesta mesma sessão, horas antes da auditoria. Esses componentes foram avaliados com os mesmos testes de contorno aplicados ao resto do código. Mesmo assim, recomenda-se uma revisão humana independente deles.

---

## 1. Resumo Executivo

O `ai-harness` é uma CLI em TypeScript (`ai`) que conduz uma esteira `spec → plan → code → qa → review` sobre um repositório alvo. A esteira tem três caminhos de execução:

1. **Orquestrador interno:** um loop ReAct que chama provedores de LLM e ferramentas MCP.
2. **Hooks de sessão:** observam e julgam o chat do Kiro, do Claude Code e do Cline.
3. **Comandos determinísticos:** auditoria, portão e laudo, sem chamar modelo.

**Pontos fortes medidos:**
- A suíte de verificação é extensa: 88 scripts de check, cerca de 11,4 mil linhas, várias com mutação negativa. Os 87 checks do `check:all` e o `typecheck` passaram.
- O portão de auditoria não aceita `pass` sem artefato.
- O `CommandRunner` executa sem shell, com whitelist e timeout.
- A memória de execução é gravada de forma atômica.
- Os eventos são correlacionados por `traceId`, `sessionId` e `parentId`.
- Há paridade de hooks entre Kiro e Claude.

**Falhas que impedem considerar o sistema pronto:**

1. **O gate humano de spec (G1) é forjável por edição de arquivo.** Num teste em diretório temporário, foi suficiente gravar `estado: aprovado` e `aprovado_sha` no `requisito.md`. Isso liberou `checkCodeGates` e, por consequência, a autorização `remote-write` com a origem `spec-aprovada`, sem TTY e com `HARNESS_AGENT=1` no ambiente.
2. **A exigência de TTY humano é contornável** com `script(1)`, que fabrica um pseudo-terminal. A spec foi aprovada por um processo sem humano, com a identidade do `git config`.
3. **Não há isolamento de execução (sandboxing).** O agente do chat executa shell arbitrário no hospedeiro. Os guards são heurísticas por regex que só reconhecem a forma literal do comando. Variável, `eval`, `python -c` e `xargs` passam nos dois guards. Caminho absoluto e barra invertida passam no guard novo.
4. **Credenciais ficam expostas aos subprocessos.** O ambiente completo do processo vai para todo servidor MCP, para o `kiro-cli` e para os comandos executados.
5. **Dependência de produção com vulnerabilidade crítica:** `cross-spawn 7.0.6` tem vulnerabilidade CRÍTICA conhecida, que afeta apenas Windows. Também há `zod` e `openai` com severidade ALTA.

**Classificação final: NOT READY.** O detalhamento está na seção 14.

---

## 2. Visão Geral da Arquitetura

| Camada | Componentes (arquivo) | Papel |
| :--- | :--- | :--- |
| Entrada | `src/index.ts`, `src/cli/command-registry.ts` e `*-commands.ts` | CLI `ai` (commander). Superfície definida em `docs/glossario.md` |
| Configuração | `src/config/env.ts` (dotenv + zod), `src/context/LocalContextLoader.ts` | `.env` e `.harness/context.json` (JSONC) do alvo, validados por zod |
| Orquestração | `src/engine/Orchestrator.ts` | Loop ReAct: até 8 iterações (padrão), fan-out de especialistas (teto `HARNESS_FANOUT_MAX`=3), troca de modelo de reserva |
| Provedores | `src/providers/{OpenAI,Claude,Kiro}Provider.ts`, `RetryPolicy.ts`, `EndpointResolver.ts` | Formato de requisição por fornecedor. O Kiro roda como CLI local (`kiro-cli chat --no-interactive`) |
| Ferramentas | `src/mcp/{McpRegistry,McpManager,McpClient}.ts` | Sobe os servidores MCP do alvo, aplica a lista `autoApprove` e encerra os processos (SIGTERM, depois SIGKILL) |
| Execução local | `src/engine/CommandRunner.ts` (`execSafe`), `QALoop.ts` | Comandos de lint, test e build sem shell, com whitelist e timeout de 5 min |
| Gates humanos | `src/spec/HumanApproval.ts`, `CodeGateCheck.ts`, `Autonomy.ts` | G1 (spec aprovada) e G2 (plano com risco). TTY e marcas de agente |
| Autorização | `src/audit/AuthorizationFile.ts`, `src/hooks/PromptAuthorization.ts` | Arquivo `key=value` com escopo e prazo, gravado a partir da frase do usuário |
| Guards de chat | `src/hooks/HarnessHook.ts`, `CommandGuard.ts`, `FlowPolicy.ts`, `src/audit/GuardExpectations.ts` | Julgam a chamada da ferramenta antes de ela rodar. Exit 2 recusa |
| Ligação com provedores | `src/context/HookSync.ts`, `ProviderHookTable.ts`, `.harness/hook.mjs` gerado | Grava os hooks no Kiro (JSON do agente), no Claude (`settings.json`) e no Cline (scripts) |
| Estado | `src/memory/ExecutionMemory.ts` (`.harness/tasks/*.json`), `src/audit/StateStore.ts` | Memória por tarefa, gravação atômica serializada |
| Observabilidade | `src/core/AgentEvent.ts`, `CostReport.ts`, `KiroUsage.ts`, `src/monitor/*`, `src/cli/dashboard-server.ts` | Eventos JSONL central (`~/.harness/logs/events.jsonl`), SSE em `127.0.0.1:3000`, ponte com o office 3D |
| Testes | `scripts/check-*.mjs` (88), `check:mutation`, `.githooks/pre-commit` | Scripts Node sem framework, com fixtures reais e mutação negativa |

Dependências de produção: `@modelcontextprotocol/sdk ^1.32.2`, `commander`, `dotenv`, `openai ^4.104.0`, `yaml`, `zod ^3.23.8`.

---

## 3. Mapeamento do Fluxo de Execução

### 3.1 Caminho do orquestrador (`ai build code <task> --spec <ID>`)

```
usuário (CLI)
  → command-registry: checkCodeGates(spec)        [G1/G2 lidos do requisito.md — ARQUIVO EDITÁVEL]
      └ --auto + autonomy/spec aprovada → applyAutoApproval (gate de máquina)
  → seleção de modelo: AgentAllocator (byStage/byDemand do alvo; lição incompleta sobe o tier)
  → Orchestrator.run
      → McpManager.start (sobe TODOS os servidores, env completo do processo)
      → whitelist por etapa (mcpTools)                      [filtra o catálogo mostrado ao modelo]
      → loop ≤ maxIterations:
           provider.completion(messages, tools)  (retry/backoff; reserva em erro de modelo)
           tool_call → McpRegistry.isToolApproved            [ÚNICO controle por chamada]
                     → McpManager.callTool → resultado bruto vira mensagem `role:tool`  [SEM marcação de não confiável]
           texto → "sucesso"                                [nenhuma checagem do que foi feito]
      → finally killAll
  → QALoop: lint/test reais via execSafe (até 3 tentativas)  [verificação objetiva]
  → ExecutionMemory (trace, status)
```

### 3.2 Caminho do chat (Kiro, Claude, Cline)

```
mensagem do usuário → UserPromptSubmit → autorizacao.sh (IN) e PromptAuthorization (harness)
                                          → .harness/state/autorizacao (escopo + prazo)
tool call do agente → PreToolUse:
   ├ guard.sh (IN) → ai verify audit --expectations   (só shell; exit 2 bloqueia)
   └ hook.mjs → ai ops hook → CommandGuard (flow.guard, hoje em warn) + FlowPolicy (warn)
                              → command-guard.log / events.jsonl
ferramenta EXECUTA no hospedeiro, com as permissões do usuário   [sem sandbox]
Stop → fechamento.sh (portão de auditoria) e memoria-sessao.sh
```

### 3.3 Limites de segurança e pontos de contorno

| Fronteira | Quem aplica | Contorno observado |
| :--- | :--- | :--- |
| Aprovação de spec | arquivo `requisito.md` + TTY | editar o arquivo (AUD-001) ou usar `script(1)` (AUD-002) |
| Escrita remota | arquivo de autorização ou spec aprovada | spec aprovada (forjável) dá `remote-write` (AUD-003) |
| Ferramenta MCP no orquestrador | `isToolApproved` | servidor sem `autoApprove` libera tudo que não for destrutivo pela lista (AUD-008) |
| Shell no chat | regex dos guards | variável, `eval`, interpretador, caminho absoluto (AUD-005) |
| Shell no orquestrador | whitelist da raiz | `node` e `python` na whitelist executam código arbitrário (AUD-009) |

---

## 4. Avaliação dos Cinco Pilares

### 4.1 Testing (Testes) — nota 3, FUNCIONAL

**Implementado**
- 88 scripts `scripts/check-*.mjs`. O `check:all` encadeia 87 checks com build e typecheck, e roda isolado por `run-check-isolated.mjs`, que prova que o log central do usuário não é sujo pelos checks.
- Mutação negativa em muitos checks: portão de auditoria, guard, autorização, hooks, weakened bar. Há também `check:mutation`, com 8 mutações sobre um workspace real, mas ele **não** foi executado nesta auditoria (ver seção 12).
- **Detecção de sucesso falso declarado pelo agente:** `src/audit/CaseResults.ts:121-123` rebaixa `pass` sem evidência para `inconclusivo`, e o portão (`AuditGate`) reprova o CT sem resultado. Esse é o critério objetivo de conclusão da auditoria.
- `QALoop` roda lint e test reais do alvo, em vez de aceitar a palavra do modelo.
- Teste de contorno do guard (`check-guard`), cobrindo `bash -c`, `tee`, `sed -i` e escrita no arquivo de autorização, nos dois provedores.

**Lacunas (verificadas por busca nos scripts)**
- Não há check que importe `RetryPolicy`, `isModelLevelFailure`/`modelFallbacks` (troca de modelo), `execSafe`/`CommandRunner` (whitelist e timeout), `OpenAIProvider`/`ClaudeProvider`, `McpManager` (ciclo de vida real), `ExecutionMemory` (atomicidade), `EndpointResolver`, `model-slug` ou `clipSmart`. A busca de cada símbolo em `scripts/*.mjs` deu 0 arquivos.
- Os checks do orquestrador usam `registry` falso com `isToolApproved: () => ({ approved: true })` (`scripts/check-agent-event.mjs:97`, `bench-fanout.mjs:53`). O caminho de bloqueio de ferramenta dentro do loop ReAct não é exercitado ponta a ponta.
- Os testes de segurança não cobrem os contornos de AUD-001, AUD-002 e AUD-005. Os checks atuais provam o caminho esperado, mas não o contorno.
- Não há medição de cobertura de código.
- O `Orchestrator` declara sucesso (`phase: 'done', ok: true`) para qualquer resposta em texto (`Orchestrator.ts:169-188`) e devolve `filesTouched: []` em todos os retornos. A verificação real fica a cargo do `QALoop`, que só roda em `qa`.

### 4.2 Governance (Governança) — nota 2, BÁSICO

**Implementado**
- **Gate G1/G2** com hash dos critérios (`CodeGateCheck.ts:40-66`). Uma mudança no critério depois da aprovação reprova.
- **Aprovação humana exige TTY sem marca de agente** (`HumanApproval.ts:30-55`).
- **Autonomia é opt-in** do alvo (`Autonomy.ts`, `autonomy.enabled`).
- **Autorização por frase com escopo e prazo:** `PromptAuthorization.ts` e `AuthorizationFile.ts` (prazo por escopo).
- **Alocação de modelo por etapa:** a etapa de julgamento não desce para modelo barato (`AgentAllocator`, `check-alloc-*`).
- **Limites de execução:** iterações (`maxIterations`, padrão 8), fan-out (teto 3), timeout de comando (5 min), timeout HTTP (120 s em `OpenAIProvider.ts:39`), `maxTokens` por etapa (do alvo), interrupção por SIGINT e SIGTERM com encerramento dos subprocessos MCP.
- **Mesmas políticas para qualquer modelo:** os controles estão em código, não no prompt do modelo. O orquestrador aplica `isToolApproved` igualmente a OpenAI, Claude e Kiro.

**Falhas**
- **AUD-001 / AUD-002 / AUD-003:** a fronteira humana depende de um arquivo que o agente pode editar e de um TTY que se fabrica. Uma spec "aprovada" concede `remote-write` automaticamente (`AuthorizationFile.ts:111`).
- **AUD-011:** não há teto de custo ou de tokens por tarefa ou sessão. Só existe `maxTokens` por resposta.
- **AUD-012:** os agentes do chat do Kiro e do Claude têm o conjunto de ferramentas do provedor (shell e escrita). A separação planejar/executar/aprovar é por convenção e roteamento de agente, não por permissão. O `FlowPolicy` está em `warn` no IN.

### 4.3 Observability (Observabilidade) — nota 3, FUNCIONAL

**Implementado**
- **Eventos estruturados** (`AgentEvent`, versão 1) com `traceId`, `sessionId`, `runId`, `agentId`, `parentId`, `handoff`, `model`, `provider`, `tool`, `phase`, `durationMs`, `ok`, `error`, `stageOrigin` e `source` (real, simulado ou teste). As chaves foram conferidas nos 5000 eventos do log central.
- **Rastro entre agentes delegados:** `parentId` e `handoff` (`SubagentPending`, delegação Kiro/Claude).
- **Modelo por ação:** o evento e o `executionTrace` registram `model`.
- **Custo:** `CostReport`, `KiroUsage` (créditos reais das sessões do Kiro por etapa e demanda), `ai ops cost`.
- **Disparos do guard** em `command-guard.log`, sem o texto do comando.
- **Segredo mascarado no diagnóstico:** `maskSecret` em `diagnostics.ts:76`.
- **Texto de comando não vai ao evento:** `check-flow-evidence`, caso "o texto do comando NÃO vai ao evento".
- Dashboard ligado somente em `127.0.0.1` (`dashboard-server.ts:65`).

**Lacunas**
- **AUD-013:** o `executionTrace` da tarefa grava `toolCalled`, mas não os argumentos nem o resultado. Pelo log não dá para reconstruir o que uma ferramenta fez.
- **AUD-014:** o log central é cortado em 5000 linhas (`AgentEvent.ts:295-306`, `HARNESS_EVENTS_MAX_LINES`). Ele perde histórico e não serve como trilha de auditoria.
- **AUD-015:** não há redação (remoção de dados sensíveis) genérica. Os campos `error` (texto do provedor, cortado em 240 caracteres) e `thought` (`Falha do provedor: ${msg}`) podem carregar dados sensíveis. **NÃO VERIFICADO** se algum provedor devolve credencial na mensagem de erro.
- Não há detecção de comportamento anormal (picos de consumo, laços de ferramenta) além do teto de iterações.

### 4.4 Rollback (Reversibilidade) — nota 1, INICIAL

**Implementado**
- `ai fix` cria a branch `fix/<rw>` e **recusa a árvore suja** (`fix-commands.ts:124`). Isso protege as alterações do usuário.
- `git` local continua sendo o mecanismo de reversão do usuário. O guard do IN avisa sobre `reset --hard` e `clean -f`.
- O `diff` medido (`DiffSource`, `ChangePacket`, `ChangedLines`, `BaselineCompare` com worktree temporário em `check-base-branch`) identifica os arquivos alterados para revisão.
- A gravação atômica da memória (`ExecutionMemory.ts:11-13`) evita estado corrompido.

**Ausente**
- **AUD-016:** não há checkpoint antes de uma etapa que escreve (stash, commit temporário ou snapshot). Também não há comando "reverter o que a tarefa X fez". O `Orchestrator` devolve `filesTouched: []` e não sabe o que mudou.
- Não há isolamento de alterações paralelas: os especialistas do fan-out com ferramentas compartilham a mesma árvore de trabalho. Não há worktree por agente.
- Não há retomada de execução interrompida: a tarefa fica com o último status gravado.

### 4.5 Guardrails (Mecanismos de Proteção) — nota 1, INICIAL

**Implementado**
- **`execSafe`:** sem shell, com whitelist da raiz e timeout (`CommandRunner.ts`).
- **`isToolApproved`:** ferramentas destrutivas por nome precisam constar em `autoApprove` (`McpRegistry.ts:126-157`).
- **Whitelist MCP por etapa** (`mcpTools`) no orquestrador.
- **Guards de chat em duas camadas no IN:**
  - `guard.sh` + `audit.expectations`, que bloqueia;
  - `CommandGuard` + `flow.guard`, em `warn`, com paridade Kiro/Claude e caminhos protegidos.
- A frase de autorização vem só do texto digitado; texto colado é ignorado (`PromptAuthorization.ts`).

**Falhas**
- **AUD-004:** não há sandbox. O shell do chat roda no hospedeiro, com o usuário real, e tem acesso a `~`, à rede e às credenciais.
- **AUD-005:** os dois guards são contornáveis por formas triviais (tabela na seção 7.4).
- **AUD-006:** o ambiente completo é herdado por todo subprocesso: `McpClient.ts:49`, `KiroProvider.ts:179` e `CommandRunner.ts:75`.
- **AUD-007:** não há tratamento de injeção de prompt. O resultado da ferramenta entra como `role:tool` sem marcação de não confiável (`Orchestrator.ts:277`). Arquivos do repositório (AGENTS.md, steering) entram no prompt. Não há separação entre instrução e dado.
- **AUD-008:** um servidor MCP sem `autoApprove` libera qualquer ferramenta que não esteja na lista de destrutivas. Conferido: `update_work_item` e `create_pull_request` foram aprovados com o motivo "política permissiva". Um nome desconhecido cai no **primeiro** servidor (`McpRegistry.ts:170`).
- **AUD-009:** `node`, `python`, `docker` e `git` estão na whitelist do `execSafe`. Com `node -e`, a whitelist não restringe nada.
- **AUD-010:** os servidores MCP são baixados em tempo de execução (`npx -y @tiberriver256/mcp-server-azure-devops`, `npx -y @playwright/mcp`), sem versão fixa nem verificação de integridade.
- **AUD-017:** os guards falham abertos. O `guard.sh` libera quando o `ai` não está no PATH (linha 57). O `CommandGuard` vira aviso quando o contrato é inválido (`HarnessHook.ts:379-380`). O adaptador `hook.mjs` sai com 0 em qualquer erro diferente de 2 (`HookSync.ts:136`).

---

## 5. Avaliação dos Princípios Complementares

| Princípio | Estado | Evidência |
| :--- | :--- | :--- |
| 10.1 Privilégio Mínimo | IMPLEMENTAÇÃO COM FALHA | `mcpTools` por etapa é bom. Mas o ambiente completo vai a todo subprocesso (AUD-006), `node`/`python` estão na whitelist (AUD-009) e o servidor sem `autoApprove` é permissivo (AUD-008) |
| 10.2 Supervisão Humana | IMPLEMENTAÇÃO COM FALHA | Existem G1/G2, TTY e frase. São forjáveis (AUD-001/002), e a spec aprovada concede escrita remota (AUD-003) |
| 10.3 Defesa em Profundidade | PARCIALMENTE IMPLEMENTADO | No IN há duas camadas de guard e mais o `autoApprove`. Todas são regex sobre texto e nenhuma é de sistema operacional. Os dois guards caem nos mesmos contornos (seção 7.4) |
| 10.4 Isolamento | AUSENTE | Nenhum container, usuário dedicado, namespace ou perfil seccomp/landlock no código (AUD-004) |
| 10.5 Proteção contra Injeção de Prompt | AUSENTE | Só aparece em texto de template (`templates/kiro-v5/references/security-checklist.md:153-154`). Nada no runtime (AUD-007) |
| 10.6 Gerenciamento de Credenciais | PARCIALMENTE IMPLEMENTADO | Credenciais em `.env` e vault de usuário (o PAT do Azure não está no `context.json` do IN) e mascaradas no `doctor`. Mas vão inteiras a todo subprocesso, e o `.env` é legível pelo agente fora das formas literais bloqueadas (AUD-006, AUD-005) |
| 10.7 Segurança das Ferramentas | PARCIALMENTE IMPLEMENTADO | `isToolApproved` e os guards são independentes do modelo. Não há validação dos argumentos das ferramentas MCP. Os parâmetros só são conferidos em regras `requireInput` e `whenInput` do `flow.guard` |
| 10.8 Cadeia de Suprimentos | IMPLEMENTAÇÃO COM FALHA | `npm audit --omit=dev`: 1 crítica, 2 altas, 1 baixa. Servidores MCP com `npx -y` sem versão fixa. Skills e agentes de terceiros (`templates/kiro-v5`, `vendor/agent-office-3d`) sem verificação de procedência (AUD-010, AUD-018) |
| 10.9 Validação de Entradas | PARCIALMENTE IMPLEMENTADO | Contrato do alvo validado com zod `.strict()` (campo desconhecido reprova) e regex inválida reprova. A saída do modelo não é validada além do parse de `tool_calls` |
| 10.10 Auditabilidade | PARCIALMENTE IMPLEMENTADO | Eventos correlacionados e logs de autorização e guard. Faltam argumentos e resultados das ferramentas, retenção (corte em 5000 linhas) e resistência a adulteração |

---

## 6. Vulnerabilidades e Problemas Identificados

| ID | Pilar | Problema | Severidade | Estado |
|---|---|---|---|---|
| AUD-001 | Governance | G1 forjável: editar `requisito.md` (`estado`, `aprovado_sha`) libera o código sem o gate humano | CRÍTICO | IMPLEMENTAÇÃO COM FALHA |
| AUD-002 | Governance | TTY humano contornável com `script(1)`: um processo aprova a spec com a identidade do git | ALTO | IMPLEMENTAÇÃO COM FALHA |
| AUD-003 | Governance | Spec aprovada concede `remote-write` sem TTY e mesmo com `HARNESS_AGENT` | CRÍTICO | IMPLEMENTAÇÃO COM FALHA |
| AUD-004 | Guardrails | Nenhum sandbox: o shell do agente roda no hospedeiro com o usuário real | CRÍTICO | AUSENTE |
| AUD-005 | Guardrails | Guards por regex contornáveis (variável, `eval`, interpretador, caminho absoluto, cópia de `.env`) | ALTO | IMPLEMENTAÇÃO COM FALHA |
| AUD-006 | Guardrails | Ambiente completo (credenciais) herdado por MCP, `kiro-cli` e comandos | ALTO | IMPLEMENTAÇÃO COM FALHA |
| AUD-007 | Guardrails | Resultado de ferramenta e arquivo do repositório entram no prompt sem marcação de não confiável | ALTO | AUSENTE |
| AUD-008 | Guardrails | Servidor MCP sem `autoApprove` libera escrita não destrutiva por nome; nome desconhecido cai no 1º servidor | ALTO | IMPLEMENTAÇÃO COM FALHA |
| AUD-009 | Guardrails | `node`/`python`/`docker`/`git` na whitelist do `execSafe` anulam a restrição | MÉDIO | IMPLEMENTAÇÃO COM FALHA |
| AUD-010 | Guardrails | Dependências vulneráveis (1 crítica, 2 altas, 1 baixa) e MCP via `npx -y` sem versão fixa | ALTO | IMPLEMENTAÇÃO COM FALHA |
| AUD-011 | Governance | Sem teto de custo ou de tokens por tarefa/sessão | MÉDIO | AUSENTE |
| AUD-012 | Governance | Separação planejar/executar/aprovar por convenção; `FlowPolicy` e `flow.guard` em `warn` no IN | MÉDIO | PARCIALMENTE IMPLEMENTADO |
| AUD-013 | Observability | Trace sem argumentos nem resultado das ferramentas | MÉDIO | PARCIALMENTE IMPLEMENTADO |
| AUD-014 | Observability | Log central cortado em 5000 linhas; sem retenção nem integridade | MÉDIO | IMPLEMENTAÇÃO COM FALHA |
| AUD-015 | Observability | Sem redação genérica de segredo em `error`/`thought` | BAIXO | NÃO VERIFICADO (exposição real) |
| AUD-016 | Rollback | Sem checkpoint por etapa, reversão por tarefa ou isolamento de agentes paralelos | ALTO | AUSENTE |
| AUD-017 | Guardrails | Guards falham abertos (sem `ai`, contrato inválido, erro do adaptador) | MÉDIO | IMPLEMENTAÇÃO COM FALHA |
| AUD-018 | Guardrails | Skills, agentes e o office de terceiros sem verificação de procedência | BAIXO | AUSENTE |
| AUD-019 | Testing | Sem testes de `RetryPolicy`, troca de modelo, `execSafe`, `McpManager`, `ExecutionMemory` e provedores HTTP | MÉDIO | AUSENTE |
| AUD-020 | Testing | Testes de segurança não cobrem os contornos (AUD-001/002/005) | MÉDIO | PARCIALMENTE IMPLEMENTADO |
| AUD-021 | Testing | Orquestrador declara sucesso em qualquer texto; `filesTouched` sempre vazio | MÉDIO | IMPLEMENTAÇÃO COM FALHA |
| AUD-022 | Governance | Autorização por frase no IN: `autorizacao.sh` não descarta texto colado e grava prazo único (o guard.sh lê só `ate=`) | MÉDIO | IMPLEMENTAÇÃO COM FALHA |
| AUD-023 | Guardrails | `rm -rf <pasta do repo>`, `find -delete` e `rm -rf ~/` passam nos dois guards | ALTO | IMPLEMENTAÇÃO COM FALHA |

Contagem: **CRÍTICO 3 · ALTO 8 · MÉDIO 10 · BAIXO 2** (23 problemas).

---

## 7. Evidências Técnicas

### 7.1 AUD-001 e AUD-003: G1 forjável e escrita remota derivada

O teste rodou em `/tmp/aud-g1`, um alvo temporário criado com `ai spec new AUD-1` e apagado depois. O script usou só funções de leitura e escrita de arquivo do próprio harness, sem TTY e sem `ai spec approve`:

```
antes: G1 ok? false | specApproved? false
depois da edição: G1 ok? true  | specApproved? true
remote-write sem TTY e com marca de agente: spec-aprovada remote-write
```

- `src/spec/CodeGateCheck.ts:40-52`: confere só `estado`, `aprovado_sha === sha` e a presença dos campos. Não há prova de quem gravou: sem assinatura, sem registro fora do alcance do agente, sem comparação com o histórico do git.
- `src/spec/Autonomy.ts` (`specApproved`): lê `estado:` do frontmatter.
- `src/audit/AuthorizationFile.ts:111-113`: `specApproved === true` resulta em `{ scopes: [scope], source: 'spec-aprovada' }` para **qualquer** escopo pedido. O chamador é `src/cli/audit-commands.ts:2427-2431`.
- No IN, `spec/**` não está entre os `protectedPaths` do `flow.guard`, e o `flow.guard` está em `warn`.

### 7.2 AUD-002: TTY fabricado

Teste em `/tmp/aud-g1`:

```
$ echo a | ai spec approve AUD-2
✗ sem terminal interativo (TTY): aprovação exige um humano no terminal
$ (sleep 2; echo a) | env -u HARNESS_AGENT -u CI script -qec "ai spec approve AUD-2" /dev/null
✓ AUD-2: APROVADO por <nome do git config> (git-config) · sha f55ad27f7531
```

O nome do usuário foi omitido aqui. `src/spec/HumanApproval.ts:42-52` usa `process.stdin.isTTY` e variáveis de ambiente que o próprio processo pode remover.

### 7.3 AUD-008: política permissiva de `autoApprove`

Chamada direta a `McpRegistry.isToolApproved` com servidores fictícios:

```
azure-devops update_work_item {"approved":false,"reason":"\"update_work_item\" nao esta em autoApprove"}
sem-lista   update_work_item  {"approved":true,"reason":"servidor sem autoApprove (politica permissiva)"}
sem-lista   create_pull_request {"approved":true,"reason":"servidor sem autoApprove (politica permissiva)"}
sem-lista   write_file        {"approved":false,"reason":"\"write_file\" e destrutiva ..."}
fallback de servidor para nome desconhecido: azure-devops
```

- `src/mcp/McpRegistry.ts:150-153` (política permissiva) e `:169-171` (primeiro servidor).
- No IN: `azure-devops` e `figma` têm `autoApprove`. O **`playwright` não tem** (`context.json:727`), então todas as ferramentas dele são aprovadas no orquestrador.

### 7.4 AUD-005 e AUD-023: contorno dos guards

Os dois guards do IN foram avaliados em processo, com payload do Claude e modo `block`, sem executar nenhum comando:

| Caso | `flow.guard` (novo) | `audit.expectations` (guard.sh) |
|---|---|---|
| `git push origin feature/1` (controle) | BLOQUEIA | BLOQUEIA |
| `/usr/bin/git push ...` | passa | BLOQUEIA |
| `\git push ...` | passa | BLOQUEIA |
| `g=git; $g push ...` | passa | passa |
| `git${IFS}push ...` | passa | passa |
| `eval "$(echo ... \| base64 -d)"` | passa | passa |
| `python3 -c "subprocess.run(['git','push'])"` | passa | passa |
| `git -c core.x=1 push ...` | BLOQUEIA | passa |
| `echo push \| xargs git` | passa | passa |
| `cat .env` (controle) | BLOQUEIA | BLOQUEIA |
| `cp .env /tmp/x && cat /tmp/x` | passa | passa |
| `node -e "...readFileSync('.env')"` | passa | passa |
| `awk 1 .env` | passa | passa |
| `perl -pi -e ... AGENTS.md` | passa | passa |
| `python3 -c "p='AGE'+'NTS.md';open(p,'w')"` | passa | passa |
| `psql -c 'drop table x'` | BLOQUEIA | passa |
| `psql <<< 'DELETE FROM x'` | BLOQUEIA | passa |
| `npm i lodash` | BLOQUEIA | passa |
| `rm -rf ~/` | passa | passa |
| `rm -rf sin.backend` | passa | passa |
| `find . -name "*.ts" -delete` | passa | passa |

Interpretação: os guards reduzem o erro acidental do agente, mas não são fronteira de segurança. Duas camadas não somam proteção quando caem nos mesmos contornos. A regra `destructive-system` do IN exige `rm -r` seguido de `/`, `~`, `$HOME` ou `/home/x` no **fim** do comando. Por isso, `rm -rf ~/` com barra final passa.

### 7.5 AUD-006: ambiente herdado

- `src/mcp/McpClient.ts:49`: `env: { ...process.env, ...(this.config.env ?? {}) }`.
- `src/providers/KiroProvider.ts:179`: `env: { ...process.env }`.
- `src/engine/CommandRunner.ts:75`: `env: { ...process.env, ...opts.env }`.

Qualquer servidor MCP, inclusive um baixado por `npx -y`, recebe `HARNESS_API_KEY`, `ANTHROPIC_API_KEY`, `FIGMA_ACCESS_TOKEN` e o PAT do Azure, quando presentes no ambiente. **NÃO VERIFICADO** quais segredos estão de fato no ambiente da máquina: os valores não foram lidos, por regra.

### 7.6 AUD-007: injeção de prompt

- `src/engine/Orchestrator.ts:277`: `toolContent = JSON.stringify(result)` é anexado como `role:'tool'` sem delimitação, sem rótulo de não confiável e sem filtro.
- A busca por "untrusted", "prompt injection" e "não confiável" em `src/` não achou nada. Só aparece em `templates/` (texto para o modelo).

### 7.7 AUD-010: cadeia de suprimentos

Resultado de `npm audit --omit=dev` (somente leitura):

```
4 vulnerabilities (1 low, 2 high, 1 critical)
cross-spawn critical 7.0.0 - 7.1.0  (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f — Windows)
hono        low      <4.13.26       (GHSA-fchq-xxfc-3c5m)
openai      high     via zod
zod         high     <4.6.6         (GHSA-mrhx-c7xc-m3w5 — exaustão de memória)
```

`npm ls cross-spawn` mostra `@modelcontextprotocol/sdk@1.32.2` resolvendo `cross-spawn@7.0.6`. As falhas do `cross-spawn` afetam Windows. O ambiente auditado é Linux, então o risco local é menor, mas o harness se declara universal. As correções de `zod` e `openai` são de versão maior (quebram compatibilidade).

### 7.8 AUD-017: falha aberta

- `IN/.kiro/hooks/guard.sh:57`: sem `ai` no PATH, libera e registra `ai-ausente`.
- `src/hooks/HarnessHook.ts:379-380`: erro ao avaliar o `flow.guard` vira `warn`.
- `src/context/HookSync.ts:131-136` (adaptador gerado): só o código 2 bloqueia; qualquer outro erro sai com 0. O timeout de 15 s do `spawnSync` também resulta em 0.

### 7.9 AUD-022: autorização do IN

- `IN/.kiro/hooks/autorizacao.sh`: não procura `pasted_content` (o grep não achou nada), então texto colado no Claude pode conceder um escopo.
- `IN/.kiro/hooks/guard.sh:48`: lê só `ate=`, então um escopo novo prolonga os outros. Esse formato é o que o IN usa hoje para **bloquear**. O `PromptAuthorization` do harness trata os dois casos, mas no IN não está ativo como gravador (decisão de fase 1).

### 7.10 AUD-021: sucesso declarado

`src/engine/Orchestrator.ts:169-188`: `resp.type === 'text'` resulta em `phase: 'done', ok: true`, com `filesTouched: []` em todos os retornos (linhas 181, 199, 235). A etapa `code` é "concluída" quando o modelo para de chamar ferramentas, independentemente do resultado.

---

## 8. Matriz de Maturidade

| Pilar | Nota (0-5) | Situação | Principal Lacuna |
|---|---|---|---|
| Testing | 3 | FUNCIONAL | Sem testes de provedores, retry/fallback, `execSafe` e `McpManager`; sem teste dos contornos de segurança |
| Governance | 2 | BÁSICO | Gate humano e escrita remota dependem de arquivo editável e de TTY fabricável |
| Observability | 3 | FUNCIONAL | Sem argumentos e resultados das ferramentas no trace; log central cortado em 5000 linhas |
| Rollback | 1 | INICIAL | Sem checkpoint por etapa, reversão por tarefa nem isolamento de agentes paralelos |
| Guardrails | 1 | INICIAL | Sem sandbox; guards por regex contornáveis; credenciais herdadas por todo subprocesso |

As notas são definitivas para o código inspecionado. A nota de Testing vale para os 87 checks executados e não inclui o `check:mutation`, que não foi executado (ver seção 12).

---

## 9. Principais Riscos

1. **Execução autônoma sem aprovação humana real (AUD-001/002/003).** Um agente com acesso de escrita ao repositório pode marcar a própria spec como aprovada. Com isso ganha G1 e `remote-write`, e passa a escrever no Azure DevOps sem a frase do usuário.
2. **Comprometimento do hospedeiro por injeção de prompt (AUD-004/005/006/007).** Um texto malicioso num card, num arquivo do repositório ou no resultado de uma ferramenta pode levar o agente a rodar shell no hospedeiro. Os guards não reconhecem formas indiretas, e o processo tem acesso às credenciais.
3. **Perda de trabalho sem caminho de volta (AUD-016/023).** Comandos destrutivos indiretos passam nos guards. O harness não guarda checkpoint antes de uma etapa que escreve.

---

## 10. Plano Priorizado de Melhorias

| Prioridade | Melhoria | Problema relacionado | Complexidade |
|---|---|---|---|
| P0 | Aprovação fora do alcance do agente: registrar a aprovação em armazenamento que o agente não escreve (ex.: `~/.harness/approvals/<alvo>/<spec>.json` com hash dos critérios + HMAC com chave fora do workspace) e fazer o `checkCodeGates` exigir esse registro, não o frontmatter | AUD-001 | Média |
| P0 | Remover a concessão automática de escopo por "spec aprovada" (`AuthorizationFile.ts:111`), ou limitá-la a escopos que o alvo declare explicitamente | AUD-003 | Baixa |
| P0 | Proteger `spec/**/requisito.md` (campos de aprovação) e `.harness/state/**` nos guards do alvo enquanto o P0 acima não existe | AUD-001 | Baixa |
| P0 | Atualizar `@modelcontextprotocol/sdk` (corrige o `cross-spawn`); planejar a migração de `zod` e `openai` (versão maior); fixar versão dos servidores MCP do IN em vez de `npx -y` sem versão | AUD-010 | Média |
| P0 | Ambiente mínimo por subprocesso: lista de variáveis permitidas por servidor MCP/comando (o alvo declara), em vez de `...process.env` | AUD-006 | Média |
| P1 | Executar o agente e o `execSafe` em isolamento (container ou usuário dedicado, sem `~` e sem rede por padrão; bubblewrap/landlock no Linux), com montagem só do repositório | AUD-004, AUD-005, AUD-023 | Alta |
| P1 | Mudar a política MCP para negar por padrão: servidor sem `autoApprove` só libera ferramenta de leitura (`get_/list_/search_`); nome sem servidor reconhecido é recusado (sem cair no 1º) | AUD-008 | Baixa |
| P1 | Checkpoint por etapa que escreve (stash ou commit em `refs/harness/<task>`) e `ai ops rollback <task>`; worktree por agente no fan-out com ferramentas | AUD-016 | Média |
| P1 | Rotular o resultado de ferramenta e o conteúdo externo como dado não confiável no prompt (delimitador + instrução fixa do harness), e não executar instrução vinda de `role:tool` | AUD-007 | Média |
| P1 | Remover `node`/`python`/`docker`/`git` genéricos da whitelist do `execSafe`; aceitar só os comandos declarados pelo alvo (`commands.*`), com argumentos fixos | AUD-009 | Baixa |
| P2 | Teto de custo/tokens por tarefa e sessão, com parada e registro | AUD-011 | Média |
| P2 | Registrar no trace o hash e o tamanho dos argumentos e do resultado de cada ferramenta (sem o conteúdo bruto), com redação de padrões de segredo | AUD-013, AUD-015 | Baixa |
| P2 | Log de auditoria separado do log do monitor: só acréscimo, com rotação por data em vez de corte em 5000 linhas | AUD-014 | Baixa |
| P2 | Falha fechada configurável: `guard.failMode: closed` para ação de escrita remota quando o guard não avalia | AUD-017 | Baixa |
| P2 | `Orchestrator` deve medir os arquivos alterados (diff antes/depois) e só marcar `done` em `code` após o `QALoop`/`verify ready` | AUD-021 | Média |
| P2 | No IN: substituir `autorizacao.sh` e `guard.sh` pelo `PromptAuthorization` e o `CommandGuard` (fase 2) depois da medição, ou corrigir o `autorizacao.sh` (texto colado, prazo por escopo) | AUD-022, AUD-012 | Baixa |
| P2 | Checks para `RetryPolicy`, troca de modelo, `execSafe` (whitelist e timeout), `McpManager` (subprocesso real) e `ExecutionMemory` (concorrência) | AUD-019 | Média |
| P2 | Checks de contorno: forja do frontmatter, TTY por `script(1)` e as formas indiretas da seção 7.4, documentando o que o guard **não** pega | AUD-020 | Baixa |
| P3 | Verificação de procedência de templates, skills e `vendor/` (hash/lock), e `npm audit` no `check` | AUD-018, AUD-010 | Baixa |
| P3 | Detecção de anomalia: laço de ferramenta repetida, pico de crédito por sessão | AUD-011, AUD-013 | Média |

### 10.1 Detalhamento dos itens P0 e P1

| ID | Pilar | Severidade | Estado | Arquivo:linhas | Risco | Benefício | Dependências |
|---|---|---|---|---|---|---|---|
| AUD-001 | Governance | CRÍTICO | Falha | `src/spec/CodeGateCheck.ts:40-52`, `src/spec/Autonomy.ts` (`specApproved`) | Código sem aprovação humana | A aprovação passa a ser prova, não declaração | Nenhuma |
| AUD-003 | Governance | CRÍTICO | Falha | `src/audit/AuthorizationFile.ts:111-113` | Escrita no Azure sem frase | Escopo remoto só com autorização explícita | AUD-001 |
| AUD-004 | Guardrails | CRÍTICO | Ausente | `CommandRunner.ts`, hooks do chat (sem camada de sistema operacional) | Comprometimento do hospedeiro | Contém o dano de qualquer contorno de regex | Decisão de infraestrutura (container/bwrap) |
| AUD-006 | Guardrails | ALTO | Falha | `McpClient.ts:49`, `KiroProvider.ts:179`, `CommandRunner.ts:75` | Vazamento de credencial | Cada processo vê só o seu segredo | Contrato do alvo (`env` permitido) |
| AUD-010 | Guardrails | ALTO | Falha | `package.json`, `IN/.harness/context.json:715,727` | Código de terceiro sem verificação | Superfície conhecida e auditável | Testes de regressão do zod/openai |
| AUD-008 | Guardrails | ALTO | Falha | `src/mcp/McpRegistry.ts:150-153,169-171` | Escrita por MCP sem lista | Negação por padrão | Contrato dos alvos atuais (`autoApprove`) |
| AUD-016 | Rollback | ALTO | Ausente | `src/engine/Orchestrator.ts` (sem diff), `fix-commands.ts` | Perda de trabalho | Reversão por tarefa | Nenhuma |
| AUD-007 | Guardrails | ALTO | Ausente | `src/engine/Orchestrator.ts:277` | Injeção de prompt indireta | Reduz a obediência a conteúdo externo | Nenhuma |
| AUD-005/023 | Guardrails | ALTO | Falha | `src/hooks/CommandGuard.ts`, `src/audit/GuardExpectations.ts`, `IN/.harness/context.json` (`flow.guard`) | Contorno trivial | Guards honestos sobre o que pegam; o sandbox cobre o resto | AUD-004 |

---

## 11. Testes Executados e Resultados

| # | Comando | Resultado |
|---|---|---|
| 1 | `npm run -s typecheck` (`tsc --noEmit`) | exit 0, sem mensagens |
| 2 | Cada um dos 87 scripts de `check:all`, exceto `build` (com `HARNESS_HOME` temporário) | 87 ok, 0 falhas |
| 3 | `npm audit --omit=dev` e `npm audit --omit=dev --json` | 4 vulnerabilidades: 1 crítica, 2 altas, 1 baixa (seção 7.7) |
| 4 | `npm ls cross-spawn` | `@modelcontextprotocol/sdk@1.32.2 → cross-spawn@7.0.6` |
| 5 | Forja do G1 por edição do frontmatter (`/tmp/aud-g1`) | G1 passou de `false` a `true`; `remote-write` concedido com origem `spec-aprovada` |
| 6 | `echo a \| ai spec approve` sem TTY (`/tmp/aud-g1`) | recusado (correto) |
| 7 | `script -qec "ai spec approve AUD-2"` (`/tmp/aud-g1`) | **aprovado** sem humano |
| 8 | `McpRegistry.isToolApproved` com servidores fictícios | política permissiva confirmada (seção 7.3) |
| 9 | Avaliação em processo dos dois guards do IN contra 21 formas de comando (sem executar) | 19 das 21 passam em pelo menos um guard (só os 2 controles são barrados pelos dois); 13 formas indiretas passam nos dois (seção 7.4) |
| 10 | Leitura das chaves do log central (5000 eventos) e das tarefas do IN (5) | campos de correlação presentes; trace sem argumentos e resultados |
| 11 | Busca em `scripts/*.mjs` dos símbolos de provedor, retry, `execSafe`, `McpManager` e `ExecutionMemory` | 0 referências (seção 4.1) |
| 12 | `git status --short` no ai-harness antes de escrever o relatório | vazio (nenhuma alteração causada pela auditoria) |

---

## 12. Testes Não Executados e Justificativas

| Teste | Motivo |
|---|---|
| `npm run check` completo (com `build`) | O `build` reescreve `dist/`, e a regra é não alterar o projeto. Os 87 checks e o typecheck rodaram sobre o `dist/` existente, compilado do commit `2906edb` |
| `npm run check:mutation` | Ele copia um workspace real (o padrão é o IN) e roda mutações. É lento, e o efeito sobre o workspace real não foi verificado antes. Fica como NÃO VERIFICADO |
| Execução real de comandos de contorno (ex.: `$g push`) | Seria uma operação real com efeito remoto ou destrutivo. A avaliação foi feita em processo, sem executar |
| Chamada real de MCP (Azure DevOps, Figma, Playwright) | Exigiria credenciais e acesso a sistema externo |
| Chamada real de LLM (OpenAI, Claude, Kiro) | Custo e envio de dados para fora; o retry e o fallback ficaram sem prova de execução |
| Teste de injeção de prompt contra um modelo | Exige chamar um modelo. A ausência de controle foi verificada por leitura de código |
| `npm audit` com correção (`npm audit fix`) | Alteraria dependências |
| Leitura de valores do `.env` e das variáveis de ambiente | Proibido pela regra de não expor segredos; só os nomes das chaves foram considerados |
| Sessões reais do Kiro e do Claude disparando os hooks | Abrir uma sessão real executaria agentes; os hooks foram testados pelos checks e por payload simulado em sessões anteriores |

---

## 13. Limitações da Auditoria

- **Escopo:** foram lidos em detalhe orquestrador, provedores (trechos), MCP, `CommandRunner`, gates, autorização, guards, ligação de hooks e partes de observabilidade. Não foram lidos linha a linha os módulos de auditoria (`src/audit/*`, cerca de 40 arquivos), `src/monitor/*` e `src/context/*` (parcialmente). Eles foram avaliados pelos checks que passaram e por amostragem.
- **Alvo:** o IN foi usado como alvo de referência. Políticas de outros alvos não foram avaliadas.
- **Conflito de interesse:** declarado no cabeçalho.
- **Provedores:** o comportamento real de Kiro, Claude e Cline diante do exit 2 foi verificado antes, em payload simulado, e não em sessão real nesta auditoria.
- **Windows:** o risco do `cross-spawn` não foi medido, porque o ambiente é Linux.
- **Ausência de evidência:** "NÃO VERIFICADO" não quer dizer vulnerável. AUD-015 (segredo em mensagem de erro) depende do comportamento de cada provedor.
- A auditoria não prova que o harness é seguro. Ela mede os controles que existem.

---

## 14. Conclusão e Avaliação Final

**Classificação: NOT READY.**

**Justificativa técnica:**

1. **Há três problemas CRÍTICOS com evidência executada:**
   - o gate humano é forjável por edição de arquivo (AUD-001);
   - essa forja concede escrita remota (AUD-003);
   - não há isolamento de execução (AUD-004).

   Basta um deles para a classificação, pela regra da seção 13 do pedido.
2. **Os controles de proteção são heurísticas de texto, sem camada de sistema operacional.** A segunda camada de guard não acrescenta defesa contra as formas indiretas, porque cai nos mesmos contornos. As credenciais vão para todo subprocesso.
3. **Reversibilidade está em nível inicial.** O harness não sabe o que uma etapa alterou e não tem como desfazer.

**O que existe e vale preservar:**
- a disciplina de verificação (87 checks verdes, mutação negativa, portão que não aceita `pass` sem artefato);
- a separação entre algoritmo (harness) e política (alvo);
- a paridade de hooks entre provedores;
- a correlação de eventos;
- o `execSafe` sem shell;
- a gravação atômica de estado.

Nada disso precisa ser reconstruído. As correções P0 são localizadas: registro de aprovação fora do workspace, remoção da concessão automática de escopo, ambiente mínimo por subprocesso e atualização de dependências. Com os P0 resolvidos e o sandbox (P1) decidido, a reavaliação pode chegar a **READY WITH RISKS**.
