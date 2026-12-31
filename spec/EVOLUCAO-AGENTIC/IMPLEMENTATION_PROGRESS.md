# IMPLEMENTATION_PROGRESS: Acompanhamento da evolução

> **Regras deste arquivo:**
> - O agente pode mudar o estado de uma etapa para `IN_PROGRESS`, `TESTING`, `FAILED` ou `BLOCKED` e registrar evidências.
> - **Só o responsável** muda uma etapa para `PASSED` e libera a próxima, preenchendo nome, data e decisão na seção 5.
> - O agente nunca inicia uma etapa sem pedido explícito, mesmo que ela esteja `READY`.
>
> Especificação central: `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_MASTER_SPEC.md`.

**Estados:** `NOT_STARTED`, `READY`, `IN_PROGRESS`, `TESTING`, `BLOCKED`, `PASSED`, `FAILED`. Só `PASSED` libera as dependências seguintes.

## 1. Etapa atual

| Campo | Valor |
| :--- | :--- |
| Etapa atual | **ENCERRADA em 31/12/2026 — veredito APROVADA COM RESSALVAS** (`docs/implementation-evidence/FINAL/closure.md`). PHASE-00..06 e FINAL `PASSED`; 134 `tudo ok`; carga da expansão 43/43; jornada e2e ok; **R1 fechada** (6.3 modelo real: S1/S3/S6 com deepseek); 6.4 parcial (simples 2×); **R7 aberta** (Supervisor não instanciado no fluxo de CLI); **R3 fechada** (`CliAgentRuntime` genérico, `agents.cli`, `--runner cli`); **R4/R5 fechadas** (H7 aplicada; repo por tarefa no `run start`). |
| Próxima etapa candidata | — (evolução concluída) |
| Commit base do harness | `2906edb` |

## 2. Estado das etapas

| Etapa | Estado | Depende de | Bloqueios (perguntas H) | Spec |
| :--- | :--- | :--- | :--- | :--- |
| PHASE-00 | `PASSED` | — | H8 ✓ (c8), H9 (adiada p/ FINAL) | `spec/EVOLUCAO-AGENTIC/fases/PHASE-00-BASELINE.md` |
| PHASE-01A | `PASSED` | PHASE-00 (`PASSED`) | H3 ✓, H4 ✓, H10 ✓, H11 ✓, H12 ✓, H13 ✓ | `spec/EVOLUCAO-AGENTIC/fases/PHASE-01A-SECURITY-CORE.md` |
| PHASE-01B | `PASSED` | PHASE-01A | H1 ✓, H2 ✓, H6 ✓, H14 ✓ | `spec/EVOLUCAO-AGENTIC/fases/PHASE-01B-SANDBOX-APPROVAL.md` |
| PHASE-01C | `PASSED` | PHASE-01A (não em paralelo com a 1B) | H5 ✓ (remover) | `spec/EVOLUCAO-AGENTIC/fases/PHASE-01C-DEPENDENCIES.md` |
| PHASE-02 | `PASSED` | PHASE-01B, PHASE-01C | — | `spec/EVOLUCAO-AGENTIC/fases/PHASE-02-TOOL-RUNTIME.md` |
| PHASE-03 | `PASSED` | PHASE-02 | — | `spec/EVOLUCAO-AGENTIC/fases/PHASE-03-TASK-RUNTIME.md` |
| PHASE-04 | `PASSED` | PHASE-03; `CliAgentRuntime` **genérico** (`agents.cli`) — T-SBX-03 descartado em 31/12 | H7 | `spec/EVOLUCAO-AGENTIC/fases/PHASE-04-SUPERVISOR.md` |
| PHASE-05-06 | `PASSED` | PHASE-04 | — | `spec/EVOLUCAO-AGENTIC/fases/PHASE-05-06-PARALLELISM-OPTIMIZATION.md` |
| FINAL | `PASSED` | PHASE-05-06 | H9 | `spec/EVOLUCAO-AGENTIC/fases/FINAL-VALIDATION.md` |

**Ordem da 1B e da 1C:** a padrão é 1A → 1B → 1C. Alternativa permitida: 1A → 1C → 1B. Ordem escolhida: _(a registrar pelo responsável)_.

## 3. Perguntas pendentes do responsável

| ID | Pergunta | Bloqueia | Alternativas | Resposta | Data |
| :--- | :--- | :--- | :--- | :--- | :--- |
| H1 | Tipo de chave de aprovação | 1B U5 | `ed25519` com senha · `ed25519-sk` · os dois por escopo | **`ed25519` com senha** (opção a) | 29/12/2026 |
| H2 | Rede do host para MCP e Kiro até o proxy | 1B U2 | aceitar com risco registrado · exigir o proxy antes | **aceitar com risco registrado** (opção a) | 29/12/2026 |
| H3 | `approval.grantsScopes` junto da spec | 1A U1 | sim (explícito e assinado) · não (só frase e registro) | **não (só frase + registro assinado)** — D3 recomenda remover a concessão; escopo operacional só por frase/registro | 29/12/2026 |
| H4 | Lista do Playwright e hosts do `browser_navigate` | 1A U3 | lista da validação D5 · ajustada | **lista da validação D5** — `read`+`interact` propostas; negar `run_code_unsafe`/`evaluate`/`file_upload`; `browser_navigate` restrito a `localhost`/homologação | 29/12/2026 |
| H5 | SDK `openai` | 1C passo 2 | remover (só `fetch`) · atualizar a versão maior | **remover (só `fetch`)** — decisão do responsável 29/12/2026 | 29/12/2026 |
| H6 | Lançador do chat no IN | 1B U7 | recomendado · obrigatório para escrita (a partir de quando) | **recomendado** (não obrigatório) | 29/12/2026 |
| H7 | Padrões de `agents.limits` | 4 U2 | valores a definir (`maxDepth`, `maxAgents`, `maxParallel`, orçamento) | **`agents.limits` no contrato + defaults D8** (maxDepth 2, maxParallel 3, maxAgentsPerTrace 24, maxAttemptsPerTask 2, budget opcional) — `src/agents/Limits.ts`; **aplicado no `ai run start` em 31/12** (R4) | 30/12/2026 |
| H8 | Relatório de cobertura | 0 U5 | `c8` devDependency · script próprio | **`c8` devDependency** (alternativa A) | 29/12/2026 |
| H9 | Demandas reais e anonimização | 0 U7, FINAL | lista de 6 demandas · adiar para a FINAL | **benchmark real autorizado** ("eu autoriso, pode seguir em ordem com a indicacao") — 30/12/2026 | 30/12/2026 |
| H10 | Agentes do chat sem `shell` já | 1A U9 | lista sugerida na validação D12 · ajustada | **lista da validação D12** — só-leitura sem teste: `adr-reviewer`, `architecture-reviewer`, `estimation-analyst`, `risk-analyst`, `context-gatherer` | 29/12/2026 |
| H11 | Remover `docker`/`node`/`python` genéricos do `execSafe` | 1A U5 | sim · manter com escopo (não recomendado) | **sim (remover)** — comandos só via `security.commands` declarados; `docker` nunca volta | 29/12/2026 |
| H12 | Restringir o `KIRO_CLI_BIN` | 1A U8 | lista `trustedBinaries` · só o `PATH` padrão | **lista `trustedBinaries`** — caminho em `security.trustedBinaries.kiro` ou o padrão do PATH | 29/12/2026 |
| H13 | Fixar a versão do Playwright no `~/.kiro/settings/mcp.json` | 1A U3 (alvo) | sim · não (registrar o risco) | **sim (fixar)** — `@playwright/mcp@0.0.88`; requer autorização por ser arquivo pessoal | 29/12/2026 |
| H14 | Reaprovação em lote das specs do IN | 1B U6 | reaprovar · marcar como legado | **reaprovar** (opção a) | 29/12/2026 |

## 4. Execuções e evidências

| Data | Etapa / unidade | Comando(s) | Resultado | Evidência |
| :--- | :--- | :--- | :--- | :--- |
| 29/12/2026 | (preparação) | criação das specs | documentos criados; nenhum código alterado | `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_MASTER_SPEC.md`, `spec/EVOLUCAO-AGENTIC/fases/*` |
| 29/12/2026 | PHASE-00 | autorização de início | autorizada; condições 1–7 do responsável registradas em `docs/implementation-evidence/PHASE-00/authorization.md` | — |
| 29/12/2026 | PHASE-00 U1 | `node scripts/check-fakes.mjs` e `npm run check:fakes` | 24 `ok`, exit=0 | `docs/implementation-evidence/PHASE-00/U1-fakes/output.txt` |
| 29/12/2026 | PHASE-00 U1 | mutação negativa (remover `clearTimeout`) | reproduz: exit=1 | `docs/implementation-evidence/PHASE-00/U1-fakes/mutants.txt` |
| 29/12/2026 | PHASE-00 U1 | mutação negativa (4 mutantes reaplicados) | 4/4 reprovam: exit=1 | `docs/implementation-evidence/PHASE-00/U1-fakes/mutants.txt` |
| 29/12/2026 | PHASE-00 U2 | `node scripts/check-session-deps.mjs` | 11 `ok`, exit=0 (review+code gravam status/trace/cost + checks estáticos) | `docs/implementation-evidence/PHASE-00/U2-session-deps/output.txt` |
| 29/12/2026 | PHASE-00 U2 | mutação negativa (remover `deps.providerFactory`) | reprova: exit=1 | `docs/implementation-evidence/PHASE-00/U2-session-deps/mutants.txt` |
| 29/12/2026 | PHASE-00 U3 | 6 checks de caracterização do núcleo | exit=0 (80 `tudo ok` no check completo) | `docs/implementation-evidence/PHASE-00/U3-core-characterization/output.txt` |
| 29/12/2026 | PHASE-00 U3 | mutação negativa (6 mutantes, um por check) | 6/6 reprovam: exit=1 | `docs/implementation-evidence/PHASE-00/U3-core-characterization/mutants.txt` |
| 29/12/2026 | PHASE-00 U4 | 5 checks de provedores/contexto | exit=0 (85 `tudo ok` no check completo) | `docs/implementation-evidence/PHASE-00/U4-providers-context/output.txt` |
| 29/12/2026 | PHASE-00 U4 | mutação negativa (5 mutantes, um por check) | 5/5 reprovam: exit=1 | `docs/implementation-evidence/PHASE-00/U4-providers-context/mutants.txt` |
| 29/12/2026 | PHASE-00 U5 | cobertura (c8 + baseline) | 11 módulos-alvo; H8 = c8 devDependency | `docs/implementation-evidence/PHASE-00/coverage-baseline.json` |
| 29/12/2026 | PHASE-00 U5 | mutação negativa (catraca COV-02) | reprova: exit=1 | `docs/implementation-evidence/PHASE-00/U5-coverage/mutants.txt` |
| 29/12/2026 | PHASE-00 U6 | atribuição de custo (demandaDe exclui IDs + janela por delegação) | check-kiro-usage ampliado verde | `docs/implementation-evidence/PHASE-00/U6-cost-attribution/output.txt` |
| 29/12/2026 | PHASE-00 U6 | mutação negativa (janela no-op + exclusão de ID) | 2/2 reprovam: exit=1 | `docs/implementation-evidence/PHASE-00/U6-cost-attribution/mutants.txt` |
| 29/12/2026 | PHASE-00 U7 | linha de base sintética (S1–S6, 5 execuções) | baseline.md gerado; H9 adiada p/ FINAL | `docs/implementation-evidence/PHASE-00/baseline.md` |
| 29/12/2026 | PHASE-00 U8 | lacunas restantes (hook-adapter-timeout + approval-legacy) | 2 checks @legacy verdes (5 @legacy) | `docs/implementation-evidence/PHASE-00/U8-legacy-gaps/output.txt` |
| 29/12/2026 | PHASE-01A U2 | PolicyStore + Redactor + AuditLog | 3 checks novos verdes | `docs/implementation-evidence/PHASE-01A/U2-security-core/output.txt` |
| 29/12/2026 | PHASE-01A U2 | mutação negativa (remover padrão `sk-`) | reprova: exit=1 | `docs/implementation-evidence/PHASE-01A/U2-security-core/mutants.txt` |
| 29/12/2026 | PHASE-01A U4 | CredentialBroker (AUD-006) | check verde (negação por padrão) | `docs/implementation-evidence/PHASE-01A/U4-credential-broker/output.txt` |
| 29/12/2026 | PHASE-01A U4 | mutação negativa (herdar ambiente inteiro) | reprova: exit=1 | `docs/implementation-evidence/PHASE-01A/U4-credential-broker/mutants.txt` |
| 29/12/2026 | PHASE-01A U7 | redação/auditoria nos pontos existentes (AUD-013/014/015) | check-audit-log ampliado + hashArgs verde | `docs/implementation-evidence/PHASE-01A/U7-redaction-audit/output.txt` |
| 29/12/2026 | PHASE-01A U10 | dependências sem versão maior (SDK 1.32.3, cross-spawn 7.1.2, hono 4.13.28) | `npm audit --omit=dev` critical=0 | `docs/implementation-evidence/PHASE-01A/U10-dependencies/commands.txt` |
| 29/12/2026 | PHASE-01A U1 | remover concessão por spec aprovada (AUD-003); `@legacy` invertido | check-autonomy + check-approval-legacy verdes | `docs/implementation-evidence/PHASE-01A/U1-remove-spec-grant/output.txt` |
| 29/12/2026 | PHASE-01A U3 | MCP negação por padrão (AUD-008); 2 `@legacy` invertidos | check-mcp-runtime verde | `docs/implementation-evidence/PHASE-01A/U3-mcp-deny-by-default/output.txt` |
| 29/12/2026 | PHASE-01A U5 | execSafe declarado (H11, AUD-009); genéricos removidos | check-exec-safe invertido verde; check-qa-loop/verify adaptados | `docs/implementation-evidence/PHASE-01A/U5-exec-declared/output.txt` |
| 29/12/2026 | PHASE-01A U6 | failMode do adaptador (AUD-017); 2 `@legacy` invertidos | escrita+falha→exit 2 (fail-closed) | `docs/implementation-evidence/PHASE-01A/U6-failmode/output.txt` |
| 29/12/2026 | PHASE-01A U8 | KIRO_CLI_BIN restrito (H12, D4) | bin fora de trustedBinaries recusado | `docs/implementation-evidence/PHASE-01A/U8-kiro-cli-bin/output.txt` |
| 29/12/2026 | PHASE-01A U9 | revisores do chat sem shell (H10, D12-chat) | 5 agentes H10 sem shell; check-kiro-agents ampliado | `docs/implementation-evidence/PHASE-01A/U9-reviewers-no-shell/output.txt` |
| 29/12/2026 | PHASE-01B U1 | ExecutionSandbox + probe (bwrap) | check-sandbox verde (T-SBX-00/01/05) | `docs/implementation-evidence/PHASE-01B/U1-execution-sandbox/output.txt` |
| 29/12/2026 | PHASE-01B U2 | perfis com rede (mcp-net/agent-cli) | T-SBX-02/06/02b verdes | `docs/implementation-evidence/PHASE-01B/U2-network-profiles/output.txt` |
| 29/12/2026 | PHASE-01B U3 | integrar sandbox no execSafe (modo enforce) | execSafe enforce isola $HOME | `docs/implementation-evidence/PHASE-01B/U3-exec-integration/output.txt` |
| 29/12/2026 | PHASE-01B U5 (núcleo) | ApprovalService Ed25519 (ssh-keygen -Y) | APV-01/02/04/05/07/09 verdes | `docs/implementation-evidence/PHASE-01B/U5-approval-service/output.txt` |
| 29/12/2026 | PHASE-01B U5 (gate+CLI) | CodeGateCheck exige registro assinado; T-GAP-14 invertido; CLI `ai ops approval` | check-approval-legacy/check-spec/check-cli verdes | `docs/implementation-evidence/PHASE-01B/U5-approval-service/commands.txt` |
| 29/12/2026 | PHASE-01B U5 (wiring) | `ai spec approve` no TTY assina o registro (ApprovalService.sign) | build/check-spec/check-autonomy verdes | `docs/implementation-evidence/PHASE-01B/U5-approval-service/notes.md` |
| 29/12/2026 | PHASE-01B U6 | reaprovação em lote `ai spec reapprove --all` (H14) | APV-11 verde; check-cli 72 | `docs/implementation-evidence/PHASE-01B/U6-reapprove/output.txt` |
| 29/12/2026 | PHASE-01B U8 | umbrella avisa sandbox.chat=required sem lançador | check-umbrella U8 verde | `docs/implementation-evidence/PHASE-01B/U8-umbrella-warning/output.txt` |
| 29/12/2026 | PHASE-01B U7 | lançador `ai ops chat-sandbox` + `/api/pending` (somente leitura) | DSH-01/02 verdes; check-cli 73 | `docs/implementation-evidence/PHASE-01B/U7-launcher-pending/output.txt` |
| 29/12/2026 | PHASE-01C 2A (H5=remover) | removido o SDK `openai` (só `fetch`) | audit high 2→1; check-openai-provider verde; npm run check 94 | `docs/implementation-evidence/PHASE-01C/U2A-remove-openai-sdk/output.txt` |
| 29/12/2026 | validação de entrega | `npm run validate` (carga de propósito 1A/1B/1C) | 17/17 ok; coverage ratchet ok (baseline regenerado) | `docs/implementation-evidence/validate-delivery/proposito.txt` |
| 29/12/2026 | PHASE-01C 3 (zod 4) | 3a schemas + 3b `zod@^4.6.7` | `npm audit --omit=dev` total=0; npm run check 94 | `docs/implementation-evidence/PHASE-01C/U3-zod4/output.txt` |
| 29/12/2026 | PHASE-01C 4 + 3c | `templates.lock` (AUD-018) + contrato real IN/.example zod4 | check-templates-lock verde + mutante; npm run check 95 | `docs/implementation-evidence/PHASE-01C/U4-templates-lock/output.txt` |
| 29/12/2026 | PHASE-01C (gate) | `npm run check` no HEAD `a5ff0d6` | 95 `tudo ok`, 0 `FALHOU`, exit 0 | `docs/implementation-evidence/PHASE-01C/final-check-output.txt` |
| 29/12/2026 | PHASE-01C (gate) | evidências do gate (critérios 3.7 + pendências) | gate pronto para decisão do responsável | `docs/implementation-evidence/PHASE-01C/gate.md` |
| 29/12/2026 | PHASE-01C (gate, fechamento) | critério 2: zod 3 × zod 4 idênticos; critério 3: DeepSeek role:tool; lock em templates/**; passo 1 | 96 `tudo ok`; 3 mutantes reprovam | `docs/implementation-evidence/PHASE-01C/U3c-context-schema/`, `.../U1-recheck-deps/` |
| 30/12/2026 | PHASE-02 U1 | ToolRegistry (efeito pela origem, D5 8.2) + tipos | check-tool-registry 10 ok; mutante T-15 reprova; check 97 | `docs/implementation-evidence/PHASE-02/U1-tool-registry/` |
| 30/12/2026 | PHASE-02 U2 | ToolRouter (T-02/T-03; nunca cai no 1º servidor) | check-tool-router 7 ok; mutante T-02 reprova | `docs/implementation-evidence/PHASE-02/U2-tool-router/` |
| 30/12/2026 | PHASE-02 U3 | ToolPermissionEngine (T-09/T-10/T-11/T-15) | check-tool-permission 11 ok; mutante T-10 reprova | `docs/implementation-evidence/PHASE-02/U3-tool-permission/` |
| 30/12/2026 | PHASE-02 U4 | ArgValidator (JSON Schema mínimo + argRules) | check-arg-validator 11 ok; mutante required reprova | `docs/implementation-evidence/PHASE-02/U4-arg-validator/` |
| 30/12/2026 | PHASE-02 U5 | ToolExecutor + adaptadores MCP/CLI/HTTP/nativo (T-05/T-08/T-09/T-12/T-13/T-16/T-18/T-19) | check-tool-executor 18 ok (~3s); mutante permissao reprova; check 102 | `docs/implementation-evidence/PHASE-02/U5-tool-executor/` |
| 30/12/2026 | PHASE-02 U6 | ContentTrust (envelope DADO + escape; T-17) | check-content-trust 8 ok; mutante escape reprova | `docs/implementation-evidence/PHASE-02/U6-content-trust/` |
| 30/12/2026 | PHASE-02 U7 | integração com o Orchestrator (toolRuntime) + critério 1 (callTool só em adapters) | check-tool-runtime 5 ok; mutante reprova | `docs/implementation-evidence/PHASE-02/U7-orchestrator-integration/` |
| 30/12/2026 | PHASE-02 U8 | ToolDiscovery (BM25 local) + harness.tools_search (T-01) | check-tool-discovery 5 ok; mutante reprova | `docs/implementation-evidence/PHASE-02/U8-tool-discovery/` |
| 30/12/2026 | PHASE-02 U9 | bandeiras legadas ausentes (critério 5) | check-legacy-flags 3 ok; mutante reprova | `docs/implementation-evidence/PHASE-02/U9-legacy-flags/` |
| 30/12/2026 | PHASE-02 (gate) | T-04/T-06/T-07/T-14 + outputSchema + retry idempotent; gate.md | 105 `tudo ok`, 0 `FALHOU` | `docs/implementation-evidence/PHASE-02/gate.md`, `final-check-output.txt` |
| 30/12/2026 | PHASE-03 U1 | TaskGraph (transições válidas + ciclo) | check-task-graph 8 ok; mutante RUN-03 reprova | `docs/implementation-evidence/PHASE-03/U1-task-graph/` |
| 30/12/2026 | PHASE-03 U2 | TaskStore (checkpoint atômico graph.json) | check-task-store 6 ok; mutante reprova | `docs/implementation-evidence/PHASE-03/U2-task-store/` |
| 30/12/2026 | PHASE-03 U3 | PlanToGraph (tarefas.md e tasks.md → grafo) | check-plan-to-graph 7 ok | `docs/implementation-evidence/PHASE-03/U3-plan-to-graph/` |
| 30/12/2026 | PHASE-03 U4 | WorkspaceManager (worktree por tarefa/repo; P-08/P-11/P-13) | check-workspace-manager 10 ok; mutante vaza sujo reprova | `docs/implementation-evidence/PHASE-03/U4-workspace-manager/` |
| 30/12/2026 | PHASE-03 U5 | VerificationEngine (RUN-01/RUN-02/SUP-11) | check-verification-engine 12 ok; mutante escopo reprova | `docs/implementation-evidence/PHASE-03/U5-verification-engine/` |
| 30/12/2026 | PHASE-03 U6 | signal + usage nos provedores (LLMProvider) | check-provider-signal-usage 3 ok | `docs/implementation-evidence/PHASE-03/U6-signal-usage/` |
| 30/12/2026 | PHASE-03 U7 | TaskRunner (grafo sequencial; P-03/P-12) | check-task-runner 7 ok; mutante refreshReady reprova | `docs/implementation-evidence/PHASE-03/U7-task-runner/` |
| 30/12/2026 | PHASE-03 U8 | `ai run start/status/resume/cancel/rollback` + glossario | check-run-cli 4 ok; check-cli 78 | `docs/implementation-evidence/PHASE-03/U8-run-cli/` |
| 30/12/2026 | PHASE-03 U9 | CheckpointManager (rollback por tarefa; P-10) | check-checkpoint-manager 7 ok | `docs/implementation-evidence/PHASE-03/U9-checkpoint-manager/` |
| 30/12/2026 | PHASE-04 U1 | AgentSpec + AgentRegistry (caracterização do STAGE_CONFIG) | check-agent-registry 7 ok; mutante reprova | `docs/implementation-evidence/PHASE-04/U1-agent-registry/` |
| 30/12/2026 | PHASE-04 U2 | AgentManager + BudgetGuard (DEL-01/03/04, CAP-01, BUD-01, ESC-03) | check-agent-manager 13 ok; mutante DEL-01 reprova | `docs/implementation-evidence/PHASE-04/U2-agent-manager/` |
| 30/12/2026 | PHASE-04 U5 | Triage (TRI-01/02/03) | check-triage 6 ok | `docs/implementation-evidence/PHASE-04/U5-triage/` |
| 30/12/2026 | PHASE-04 U8 | `ai run start --supervisor auto|off` + triagem no JSON | check-run-cli 4 ok; check-cli 78 | `docs/implementation-evidence/PHASE-04/U8-cli-supervisor/` |
| 30/12/2026 | PHASE-04 U4 | descritor de concessão (HMAC; ESC-01/02, DEL-02) | check-grant-descriptor 7 ok | `docs/implementation-evidence/PHASE-04/U4-grant-descriptor/` |
| 30/12/2026 | PHASE-04 U6 | Supervisor (plan.propose/spawn/replan; sem write/exec) | check-supervisor 8 ok | `docs/implementation-evidence/PHASE-04/U6-supervisor/` |
| 30/12/2026 | PHASE-04 U7 | Consolidator (relatório estruturado; anexo em DADO; SUP-10/11) | check-consolidator 7 ok | `docs/implementation-evidence/PHASE-04/U7-consolidator/` |
| 30/12/2026 | PHASE-04 U3 | runtimes InProcess/Isolated/CliAgent (T-SBX-03 não entregue) | check-agent-runtimes 6 ok | `docs/implementation-evidence/PHASE-04/U3-runtimes/` |
| 30/12/2026 | PHASE-04 U9 | plano do chat: capacidades → tools (KiroAgentSync + AgentRegistry) | check-kiro-agents verde | `docs/implementation-evidence/PHASE-04/U9-chat-capabilities/` |
| 30/12/2026 | PHASE-05 U1 | escalonador paralelo (maxParallel; P-01/02/04/05) | check-task-runner-parallel 5 ok | `docs/implementation-evidence/PHASE-05/U1-parallel-scheduler/` |
| 30/12/2026 | PHASE-05 U2 | sobreposição de escopo (PAR-01) | check-scope-overlap 8 ok | `docs/implementation-evidence/PHASE-05/U2-scope-overlap/` |
| 30/12/2026 | PHASE-05 U3 | IntegrationManager (P-07/P-09/PAR-02/PAR-03) | check-integration-manager 8 ok | `docs/implementation-evidence/PHASE-05/U3-integration-manager/` |
| 30/12/2026 | PHASE-05 U4 | rollback na integração paralela (P-10 em paralelo) | check-parallel-rollback 4 ok | `docs/implementation-evidence/PHASE-05/U4-parallel-rollback/` |
| 30/12/2026 | PHASE-06 U5 | ModelRouter (MR-01..04) | check-model-router 6 ok | `docs/implementation-evidence/PHASE-06/U5-model-router/` |
| 30/12/2026 | PHASE-06 U6 | BudgetGuard em paralelo (BUD-02; pool) | check-budget-pool 9 ok | `docs/implementation-evidence/PHASE-06/U6-budget-pool/` |
| 30/12/2026 | PHASE-06 U7 | descoberta sob demanda (OPT-01; index/expand) | check-tool-discovery-ondemand 6 ok | `docs/implementation-evidence/PHASE-06/U7-discovery-ondemand/` |
| 30/12/2026 | PHASE-06 U8 | HistoryCompactor (OPT-02/03) | check-history-compactor 7 ok | `docs/implementation-evidence/PHASE-06/U8-history-compactor/` |
| 30/12/2026 | PHASE-06 U9 | benchmark paralelo sintético (S1–S6) | bench-parallel ok | `docs/implementation-evidence/PHASE-06/U9-benchmark/` |
| 30/12/2026 | FINAL | check:security-bypass (AUD-020) + SEC-PAR; coverage ratchet ok; mutation 8/8 (pré-condição pendente) | 20 barreiras; 129 `tudo ok` | `docs/implementation-evidence/FINAL/` |
| 30/12/2026 | FINAL | final-report.md (medido/hipótese/limitação; critério 6.5) | veredito indicado: APROVADA COM RESSALVAS (benchmark real não medido) | `docs/implementation-evidence/FINAL/final-report.md` |
| 30/12/2026 | FINAL (fechamento) | check:mutation verde (deixarVerde cobre pacote/review/card/resultado/repo) | 8/8 mutações; est. ok | `docs/implementation-evidence/FINAL/mutation.txt` |
| 30/12/2026 | FINAL (fechamento) | wiring: ModelRouter, HistoryCompactor+toolSearch no Orchestrator; ai run step/--parallel | check-orchestrator-wiring; 130 `tudo ok` | `docs/implementation-evidence/FINAL/` |
| 30/12/2026 | FINAL (fechamento) | H7: agents.limits no contrato + defaults D8; benchmark 3 colunas | check:agents-limits; 131 `tudo ok` | `src/agents/Limits.ts`; `benchmark/parallel-report.md` |
| 30/12/2026 | PHASE-01B U4 | T-SBX-03 MEDIDO: kiro-cli no bwrap → browser auth; read-only → EROFS; conta sem quota → BLOCKED | `PHASE-01B/U4-cli-agent-runtime/notes.md` |
| 30/12/2026 | FINAL (fechamento) | AUD-002 fechado: `ancestralScript()` recusa TTY fabricado (script(1)); T-GAP-16 invertido | check-approval-legacy verde (0 @legacy); 131 `tudo ok` | `docs/implementation-evidence/FINAL/aud002/` |
| 30/12/2026 | FINAL (6.4) | `ai run step --runner cline` (ClineCliRuntime no worktree; deepseek-flash) + repo do plano (`Repo:`) | T-1 → done (1 arquivo no escopo); 131 `tudo ok` | `docs/implementation-evidence/FINAL/benchmark/cline-deepseek-71354.md` |
| 30/12/2026 | FINAL (fechamento) | AUD-022 corrigido no alvo IN: texto colado descartado; prazo por escopo | simulado em /tmp ok | `docs/implementation-evidence/FINAL/aud022/` |
| 30/12/2026 | FINAL (6.4 — Opção A) | `--runner cline` no `ai build code/simplify` (`runStage`); ClineCliRuntime lê `usage`/`durationMs`; `check:runner-cline`; driver `bench-real-64.mjs` | check-runner-cline 8 ok; mutante reprova; 1ª medição em `real-simples.md` | `docs/implementation-evidence/FINAL/runner-cline/` |
| 30/12/2026 | FINAL (6.4 — medição com base) | driver `--base a99163d70` (pai do merge 71354); antigo × novo, IN intacto | antigo 353 s / 3 arq / +92-15; novo 2149 s / 3 arq / +133-7 | `docs/implementation-evidence/FINAL/benchmark/real-simples-base.md` |
| 31/12/2026 | FINAL (6.4 — parcial: simples 2×) | 2 execuções por fluxo (71354, base `a99163d70`, Cline+deepseek); tokens reais do `usage` | equivalência de diff (2 arq nos dois); novo ~3,5× latência e ~5× tokens in (antigo 333 s/9,3 M·in; novo 1153 s/51,0 M·in) | `docs/implementation-evidence/FINAL/benchmark/real-simples-2x.md` |
| 31/12/2026 | FINAL (carga da expansão P1+P2) | `validate:expansion` (checks de propósito fases 2–6 + transversais); `check-agentic-journey` (loop e2e via CLI, cline falso); TaskRunner grava `evidence`; `ai run step` grava `consolidated.json` | check-agentic-journey 13 ok; mutante reprova; 134 `tudo ok` | `docs/implementation-evidence/FINAL/expansion-validation/` |
| 31/12/2026 | FINAL (P3-A/P4-A) | `--fake-cline` no driver do 6.4 (overhead sem modelo: antigo ~9 s/1 chamada; novo ~3,4 s/4 chamadas; 0 token); `HARNESS_PROVIDER_TIMEOUT_MS` (env do timeout do provedor) | 6.3 com modelo real local (Ollama) **não concluiu** (>10 min, prompt 28k chars, CPU); média/complexa exigem driver multi-repo | `docs/implementation-evidence/FINAL/expansion-validation/local-model-and-overhead.md` |
| 31/12/2026 | FINAL (encerramento) | `closure.md`; doc de onboarding §3.1 (`security.*`); final-report e progress atualizados | ressalvas explícitas (R1–R5; R6 fundida em R2); 134 `tudo ok` | `docs/implementation-evidence/FINAL/closure.md` |
| 31/12/2026 | FINAL (R1 — 6.3 modelo real) | disparo com **prompt reduzido** (`--templates` mínimo: 28 425 → 1 082 chars) e **deepseek**: 3 chamadas / ~6,8 s / 1 iteração / `toolCalls=0`; veredito e ajustes registrados | deepseek respondeu e o stage concluiu; S3/S6 com Supervisor decidindo seguem não medidos | `docs/implementation-evidence/FINAL/expansion-validation/r1-real-model-deepseek.md` |
| 31/12/2026 | FINAL (R1 — teste completo + 2 fixes) | deepseek com prompt cheio: **S1** (6 tool calls), **S3** (5/5 done, `--parallel 2`, allFinal, 29 req, 160 255 in), **S6** (blocked a2; done não reexecuta); **fix** `McpManager.start()` (tools nativas sem MCP) e `stripToolArtifacts` (DSML órfão) + checks | **R1 fechada**; R7 aberta (Supervisor não instanciado no CLI) | `docs/implementation-evidence/FINAL/expansion-validation/r1-real-model-complete.md` |
| 31/12/2026 | FINAL (R2 — multi-repo) | repo por tarefa no plano (cabeçalho de seção) + driver `--repos/--bases`; overhead 0 token: média 19,9 s/10 arq/10 cham, complexa 42,8 s/13 arq/13 cham; real da média em andamento | 134 `tudo ok` (check ok); 71356/70154 parseiam repo por tarefa | `docs/implementation-evidence/FINAL/benchmark/multi-repo-e-overhead.md` |
| 31/12/2026 | FINAL (R3 — CliAgentRuntime genérico) | T-SBX-03 **descartado** (teste do SSO do kiro-cli no bwrap — provedor específico, contraria a genericidade §8 da arquitetura); `CliAgentRuntime` lê `agents.cli` do contrato + `--runner cli` (`--runner cline` segue alias); `parseClineJsonl`; schema `agents.cli`; docs | `check-agent-runtimes` 12 ok + mutação; smoke `run step --runner cli` e `build code --runner cli` ok | `docs/implementation-evidence/FINAL/expansion-validation/r3-cli-agent-runtime.md` |
| 31/12/2026 | FINAL (R4/R5) | **H7 aplicada**: `ai run start` lê `agents.limits` (maxAttempts no grafo; maxParallel = teto padrão sem `--parallel`; limites no `run.json`); **repo por tarefa** no `planToGraphRepos` do `run start` | `check-run-cli` +3 asserts; mutações reprovam; 134+ `tudo ok` | `docs/implementation-evidence/FINAL/expansion-validation/r4-r5-limits-and-repos.md` |

## 5. Gates aprovados

| Etapa | Decisão (`PASSED`/`FAILED`) | Responsável | Data | Comentário | `gate.md` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| PHASE-00 | **PASSED** | Ana Karla Santana | 29/12/2026 | aprovada no chat; `check:mutation` registrado como pendência fora do escopo (script desatualizado) | `docs/implementation-evidence/PHASE-00/gate.md` |
| PHASE-01A | **PASSED** | Ana Karla Santana | 29/12/2026 | aprovada no chat; 10 unidades; 91 `tudo ok`; aplica mudanças no alvo IN (context.json/mcp.json/sync-agents) autorizadas | `docs/implementation-evidence/PHASE-01A/gate.md` |
| PHASE-01B | **PASSED** | Ana Karla Santana | 29/12/2026 | aprovada no chat; 7/8 unidades (U4 BLOCKED: T-SBX-03 SSO real); 94 `tudo ok`; pendências registradas no gate | `docs/implementation-evidence/PHASE-01B/gate.md` |
| PHASE-01C | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; 6 critérios fechados; 96 `tudo ok`; 3 mutantes reprovam | `docs/implementation-evidence/PHASE-01C/gate.md` |
| PHASE-02 | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; T-01…T-19; 6 critérios; 105 `tudo ok`; 9 mutantes | `docs/implementation-evidence/PHASE-02/gate.md` |
| PHASE-03 | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; U1–U9; 7 critérios; 114 `tudo ok`; D10: não adotar LangGraph | `docs/implementation-evidence/PHASE-03/gate.md` |
| PHASE-04 | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; U1–U9; 8 critérios; 121 `tudo ok`; H7 NÃO RESPONDIDA (limites de fixture); CliAgentRuntime não entregue (T-SBX-03) | `docs/implementation-evidence/PHASE-04/gate.md` |
| PHASE-05 (Parte 5) | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; U1–U4; PAR-01..03; pendência SEC-PAR | `docs/implementation-evidence/PHASE-05/gate-part5.md` |
| PHASE-06 (Parte 6) | **PASSED** | Ana Karla Santana | 30/12/2026 | aprovada no chat; U5–U9; MR/BUD/OPT; pendências registradas | `docs/implementation-evidence/PHASE-06/gate-part6.md` |
| FINAL | **PASSED** | Ana Karla Santana | 31/12/2026 | veredito **APROVADA COM RESSALVAS — encerrada com ressalvas explícitas e diagnosticadas**: 6.1/6.2/6.3 ok (134 `tudo ok`); 6.4 parcial (simples 2×; média/complexa só overhead) e amostra 1/classe; 6.3 com modelo real medido (R1) — ver `closure.md` | `docs/implementation-evidence/FINAL/final-report.md` |

## 6. Testes por etapa

| Etapa | Executados | Aprovados | Reprovados | Mutantes reprovados / total | Observação |
| :--- | ---: | ---: | ---: | :--- | :--- |
| PHASE-00 U1 | `check-fakes` (24 `ok`) | 24 | 0 | 4/4 | 4 mutantes reaplicados: erro do roteiro, registro MCP, isError, clearTimeout |
| PHASE-00 U2 | `check-session-deps` (11 `ok`) | 11 | 0 | 1/1 | mutante remove `deps.providerFactory` → check estático reprova |
| PHASE-00 U3 | 6 checks de caracterização | 6 checks verdes | 0 | 6/6 | 1 mutante por check (orchestrator, retry, exec, mcp, memory, qa) |
| PHASE-00 U4 | 5 checks de provedores/contexto | 5 checks verdes | 0 | 5/5 | 1 mutante por check (openai, claude, kiro, context, endpoint) |
| PHASE-00 U5 | cobertura + catraca | 11 módulos-alvo | 0 | 1/1 | mutante esvazia check → cobertura cai e catraca reprova |
| PHASE-00 U6 | atribuição de custo | check-kiro-usage ampliado | 0 | 2/2 | janela no-op e exclusão de ID reprovam |
| PHASE-00 U8 | lacunas restantes | 2 checks @legacy | 0 | — | @legacy (a inversão é a evidência da correção) |
| PHASE-01A U2 | PolicyStore + Redactor + AuditLog | 3 checks | 0 | 1/1 | remover padrão sk- reprova; policy/audit têm mutação nativa nas asserções |
| PHASE-01A U4 | CredentialBroker | 1 check | 0 | 1/1 | herdar ambiente inteiro reprova (AUD-006) |

## 7. Riscos conhecidos

| Risco | Origem | Mitigação prevista | Estado |
| :--- | :--- | :--- | :--- |
| A credencial do Kiro dentro do perfil `agent-cli` | Validação D1 | Nenhuma no harness; tempo de vida do token | aberto (residual) |
| Loopback do host nos perfis com rede | Validação D1/H2 | Proxy de saída | aberto |
| `mcp.json` global do Kiro fora do contrato | Validação D5 | Aviso no `umbrella check`; H13 | aberto |
| Atualização da distribuição restringindo userns | Validação 8.2 | `probe` com falha fechada | aberto |
| SSO do Kiro no bwrap | Validação D1 (hipótese) | T-SBX-03 | não testado |
| `/proc/<pid>/environ` legível por processo do mesmo usuário até a 1B | PHASE-01A | Sandbox (1B) | aberto até a 1B |
| Engenharia social na aprovação | Validação 8.2 | Payload legível na assinatura | aberto (residual) |
| `check-mutation.mjs` aponta para `.harness/audit/59076` (formato que o gate rejeita) | Migração da auditoria (10/12) | Corrigir o script para o local migrado (`qa-harness/auditorias/`) + resolver o repo | **aberto (fora do escopo da Fase 0)** |

## 8. Desvios de escopo e propostas de mudança

| Data | Etapa | Descrição | Justificativa | Decisão |
| :--- | :--- | :--- | :--- | :--- |
| 29/12/2026 | PHASE-01A / 01C | O passo 1 de dependências (`cross-spawn`, `hono`, SDK MCP) foi colocado na 1A, conforme a validação D6, em vez de na 1C, como sugeriu o pedido | Corrige a vulnerabilidade crítica mais cedo, sem troca de versão maior | **confirmado pelo responsável em 29/12/2026**: fica na 1A; proibido antecipar na Fase 0 |
| 29/12/2026 | PHASE-01A U9 | Gap de paridade de provedor: a U9 (H10, revisor sem shell) foi aplicada só no Kiro; o Cline ficou com `bash` nas etapas de revisão (o escopo da spec citava "ClineAgentSync (equivalente)") | Paridade Kiro↔Cline exigida (PHASE-02 crit. 6; PHASE-01A U9) | **corrigido** (commit `9134239`): ClineAgentSync sem `bash` em qa/review/debug/webperf/audit + check; Claude não gera agentes com shell (não se aplica) |
| 29/12/2026 | (documentação de adoção) | PENDENTE até o fim da implementação: atualizar `docs/como-configurar-um-repositorio.md` com o checklist de "ligar o novo harness nos repositórios" (security.sandbox/commands/credentials/trustedBinaries/failMode; negação por padrão do MCP; `ai ops cline sync-agents --emit` além do Kiro; gate de onboarding) | Responsável pediu (29/12/2026): documentar o que é preciso para ligar o harness nos repositórios após finalizar a implementação | **decisão do responsável: opção A** (aplicar a doc ao final da implementação). **✅ aplicada em 31/12/2026**: `docs/como-configurar-um-repositorio.md` §3.1 (`security.*`: sandbox/failMode/commands/credentials/trustedBinaries), MCP deny-by-default e gate |
| 29/12/2026 | (validação pós-implementação) | Carga de testes em toda a implementação (1A+1B) para validar o objetivo, depois dos gates | Pedido do responsável ao aprovar a 1B (29/12/2026) | **✅ feita em 31/12/2026**: `npm run validate:expansion` (fases 2–6 + transversais) + `check-agentic-journey` (loop e2e, 13 ok) + `npm run check` 134 `tudo ok` → `docs/implementation-evidence/FINAL/expansion-validation/` |
| 31/12/2026 | PHASE-04 U3 (R3) | **T-SBX-03 descartado** e `CliAgentRuntime` generalizado: executa o CLI que o alvo declara em `agents.cli` (cline, kiro-cli, claude, codex…) com `--runner cli`; `--runner cline` fica como alias | Princípio de genericidade (`docs/arquitetura.md` §8): nenhum nome de produto/binário vive no `src/`; o harness precisa funcionar com **qualquer CLI de qualquer provedor** | **aprovado pelo responsável** ("o harness é para funcionar em qualquer cli de qualquer provedor"); evidência em `FINAL/expansion-validation/r3-cli-agent-runtime.md` |
