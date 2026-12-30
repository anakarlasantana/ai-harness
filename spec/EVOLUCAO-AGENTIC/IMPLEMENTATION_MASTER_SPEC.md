# IMPLEMENTATION_MASTER_SPEC: Evolução controlada do ai-harness

- **Base:** `ai-harness` commit `2906edb` (`main`). Alvo de referência: o workspace IN.
- **Data:** 29/12/2026.
- **Entradas:**
  - `01-auditoria/AGENTIC_HARNESS_AUDIT.md` (23 achados);
  - `03-plano/ARCHITECTURE_EVOLUTION_PLAN.md` (plano);
  - `02-validacao/ARCHITECTURE_DECISIONS_VALIDATION.md` (12 decisões validadas, 14 perguntas H1–H14).

  O `SECURITY_REMEDIATION_PLAN.md` **não existe**.
- **Precedência:** quando os documentos divergem, vale nesta ordem:
  1. o código atual;
  2. a `02-validacao/ARCHITECTURE_DECISIONS_VALIDATION.md` (seção 8.1 lista as correções ao plano);
  3. o plano;
  4. a auditoria.

  O AUD-009 está reclassificado de MÉDIO para **ALTO** (validação, C6).

---

## 1. Objetivo geral

Transformar o ai-harness num runtime de agentes independente de provedor. Nele, um **Supervisor** decompõe objetivos, delega a especialistas, descobre ferramentas, executa em paralelo com isolamento e consolida resultados **verificados**. Uma camada determinística (**Security Core**) decide toda permissão, isola toda execução e registra todo efeito.

A evolução é **incremental**: nenhuma etapa reconstrói componentes que já funcionam. Ela reaproveita `LLMProvider`, `RetryPolicy`, `AgentAllocator`, `AgentRouter`, `EventBus`, `ExecutionMemory`, o portão de auditoria, os hooks e o `CommandGuard`.

## 2. Estado atual (fatos verificados)

| Aspecto | Estado | Fonte |
| :--- | :--- | :--- |
| Orquestração | Loop ReAct de uma etapa fixa, escolhida pelo comando; fan-out com lista estática por etapa; consolidação por concatenação | `src/engine/Orchestrator.ts`, `src/cli/command-registry.ts:350`, `src/context/stages.ts` |
| Conclusão | `done` quando o modelo para de chamar ferramentas; `filesTouched: []` sempre | `Orchestrator.ts:169-199,235` |
| Ferramentas | MCP com `autoApprove`; permissivo sem lista; queda no 1º servidor; filtro só no catálogo | `src/mcp/McpRegistry.ts:126-171`, `Orchestrator.ts:96-105` |
| Execução local | `execSafe` sem shell, whitelist da raiz (inclui `docker`, `node`, `python`, `git`), ambiente completo | `src/engine/CommandRunner.ts` |
| Aprovação | Frontmatter de `requisito.md` + TTY; forjável | `src/spec/HumanApproval.ts`, `CodeGateCheck.ts` |
| Autorização | Frase → arquivo de escopo; **spec aprovada concede qualquer escopo** | `src/audit/AuthorizationFile.ts:111-113` |
| Isolamento | Nenhum; `bwrap` 0.9.0 disponível, userns habilitado | validação D1 |
| Testes | 88 scripts `check-*.mjs`, 87 checks no `check:all` verdes; 62/154 módulos sem import direto em check | auditoria, plano 16.1 |
| Custo | Crédito real do Kiro por sessão; 91,7% sem etapa atribuída; sem tokens | `ai ops cost --kiro --json` |

## 3. Arquitetura de destino (resumo)

Detalhe e diagramas: `03-plano/ARCHITECTURE_EVOLUTION_PLAN.md`, seções 5–11 e apêndice A. Valem os ajustes da validação, seção 9.

```
CLI (ai …) ─┬─ Triage ─┬─ caminho simples: AgentRuntime único
            │          └─ Supervisor ─ TaskGraph ─ AgentManager ─ AgentRuntime (InProcess/Isolated/CliAgent)
            │                                                      ├─ ModelRouter → LLMProvider (OpenAI/Claude/Kiro/Fake)
            │                                                      └─ ToolExecutor → ToolPermissionEngine → adaptadores (MCP/CLI/HTTP/nativo)
            └─ Security Core: PolicyStore · AuthorizationEngine · ApprovalService (Ed25519) · CredentialBroker
                              · ExecutionSandbox (bwrap) · AuditLog · Redactor · BudgetGuard · ContentTrust
               Workspace: WorkspaceManager (worktree) · CheckpointManager · IntegrationManager · VerificationEngine
```

## 4. Princípios e decisões arquiteturais

**Princípios** (valem para todas as etapas):

1. O modelo decide **o quê**; a infraestrutura decide **se pode**. Permissão nunca depende de prompt.
2. Negação por padrão. Falha de autorização, sandbox ou validação **bloqueia** (fail-closed para as classes críticas).
3. Nenhum `done` sem evidência verificada por código.
4. A árvore de trabalho do usuário fica intocada até uma integração aprovada.
5. Mesma política para qualquer provedor no plano interno. No plano do chat, a contenção é o sandbox do processo do provedor.
6. Algoritmo no harness, política no alvo (regra do `AGENTS.md`). Nome de produto não entra em `src/`.
7. Orientação de afunilamento é **fonte única e portão**: todo agente/subagente (chat Kiro/Cline, umbrella, plano interno, `ai run`) recebe a mesma orientação (`src/context/AgentOrientation.ts`); nenhum montador de prompt duplica o texto; o texto fala de capacidades do harness, não de provedor; verificado por `check-agent-orientation`.

**Decisões validadas** (fonte: `02-validacao/ARCHITECTURE_DECISIONS_VALIDATION.md`, seção 3):

| # | Decisão final | Etapa |
| :--- | :--- | :--- |
| D1 | bwrap com perfis `exec`, `mcp-local`, `mcp-net`, `agent-cli`; `$HOME` em tmpfs; Docker rootful rejeitado | 1B |
| D2 | Registro externo assinado com **Ed25519** (`ssh-keygen -Y`); `-sk` para escopos críticos; nonce, validade e revogação | 1B |
| D3 | Remover a concessão de escopo por spec aprovada | 1A |
| D4 | Provedor injetado **por código** (fábrica de dependências); nenhuma flag nem variável `scripted` | 0 |
| D5 | MCP com negação por padrão aplicada no `executeOne`; nomes reais do Playwright; versão fixa; `run_code_unsafe`, `evaluate` e `file_upload` negados | 1A |
| D6 | Dependências em 3 passos: sem versão maior (1A/1C-1), `openai` (1C-2), `zod` 4 (1C-3) | 1A, 1C |
| D7 | **Rejeitada** como chat: lançador `ai ops chat-sandbox` + fila somente leitura no dashboard | 1B |
| D8 | Profundidade configurável (padrão 2), atribuída pelo `AgentManager`, com descritor de concessão; delegação plana preferida | 4 |
| D9 | Cobertura por `NODE_V8_COVERAGE` sobre os scripts atuais; catraca por módulo; sem migrar para `node:test` | 0 |
| D10 | Reavaliar o LangGraph no fim da Fase 3 com os 5 critérios; não adotar automaticamente | 3 |
| D11 | **Pendente:** instrumentar a atribuição antes de medir; protocolo de reexecução no mesmo commit | 0, Final |
| D12 | **Dividida:** plano interno sem shell livre na 1A; plano do chat em etapas, depois do sandbox | 1A, 1B, 4 |

## 5. Roadmap e dependências

```mermaid
graph LR
  P0[PHASE-00 Baseline] --> P1A[PHASE-01A Security Core]
  P1A --> P1B[PHASE-01B Sandbox e Aprovação]
  P1A --> P1C[PHASE-01C Dependências]
  P1B --> P2[PHASE-02 Tool Runtime]
  P1C --> P2
  P2 --> P3[PHASE-03 Task Runtime]
  P3 --> P4[PHASE-04 Supervisor]
  P4 --> P56[PHASE-05-06 Paralelismo e Otimização]
  P56 --> FV[FINAL-VALIDATION]
```

| Etapa | Depende de | Decisões humanas que bloqueiam | Spec |
| :--- | :--- | :--- | :--- |
| PHASE-00 | — | H8 (só a unidade de relatório c8), H9 (só a coleta com demandas reais) | `fases/PHASE-00-BASELINE.md` |
| PHASE-01A | PHASE-00 `PASSED` | H3, H4, H10, H11, H12, H13 | `fases/PHASE-01A-SECURITY-CORE.md` |
| PHASE-01B | PHASE-01A `PASSED` | H1, H2, H6, H14 | `fases/PHASE-01B-SANDBOX-APPROVAL.md` |
| PHASE-01C | PHASE-01A `PASSED` (pode correr depois ou antes da 1B, **nunca ao mesmo tempo**) | H5 | `fases/PHASE-01C-DEPENDENCIES.md` |
| PHASE-02 | 1B e 1C `PASSED` | — | `fases/PHASE-02-TOOL-RUNTIME.md` |
| PHASE-03 | PHASE-02 `PASSED` | — (D10 avaliada na saída) | `fases/PHASE-03-TASK-RUNTIME.md` |
| PHASE-04 | PHASE-03 `PASSED` | H7 | `fases/PHASE-04-SUPERVISOR.md` |
| PHASE-05-06 | PHASE-04 `PASSED` | — | `fases/PHASE-05-06-PARALLELISM-OPTIMIZATION.md` |
| FINAL | PHASE-05-06 `PASSED` | H9 (demandas do benchmark) | `fases/FINAL-VALIDATION.md` |

Não há ciclo no grafo. A 1C não pode rodar em paralelo com a 1B (regra 1 da seção 11). A ordem padrão é 1A → 1B → 1C, para que a troca de dependências seja validada sobre o código já com sandbox. A ordem 1A → 1C → 1B é permitida se as decisões H1 e H2 demorarem; quando a escolha for feita, ela é registrada no `IMPLEMENTATION_PROGRESS.md`.

### 5.1 Rastreabilidade dos 23 achados da auditoria

| Achado | Sev. | Etapa e unidade | Prova principal |
| :--- | :--- | :--- | :--- |
| AUD-001 | CRÍTICO | 01B U5 (+ caracterização 00 U8) | APV-02 |
| AUD-002 | ALTO | 01B U5 | APV-10 |
| AUD-003 | CRÍTICO | 01A U1 | `check-autonomy` invertido |
| AUD-004 | CRÍTICO | 01B U1–U4 | T-SBX-01, busca estática de `spawn` |
| AUD-005 | ALTO | 01B (contenção), 02 (ferramentas) | T-SBX-07, T-16…T-19 |
| AUD-006 | ALTO | 01A U4, 01B (`/proc`) | `check-credential-broker`, T-SBX-02 |
| AUD-007 | ALTO | 02 U6 | T-16, T-17 |
| AUD-008 | ALTO | 01A U3, 02 U2–U3 | `check-mcp-policy`, T-03, T-11 |
| AUD-009 | ALTO (reclassificado) | 01A U5 | `check-exec-safe` invertido |
| AUD-010 | ALTO | 01A U10, 01C passos 1–3 | `npm audit --omit=dev` |
| AUD-011 | MÉDIO | 04 U2, 05-06 U6 | BUD-01, BUD-02 |
| AUD-012 | MÉDIO | 01A U9, 04 U9 | `check-kiro-agents` |
| AUD-013 | MÉDIO | 01A U7, 02 (reconstrução) | `check-audit-log`, critério 4 da Fase 2 |
| AUD-014 | MÉDIO | 01A U2 | `ai ops audit verify` |
| AUD-015 | BAIXO | 01A U2/U7 | `check-redactor` |
| AUD-016 | ALTO | 03 U4/U9, 05-06 U3/U4 | P-08…P-12, P-07/P-10 em paralelo |
| AUD-017 | MÉDIO | 01A U6 | `check-hook-adapter-timeout` invertido |
| AUD-018 | BAIXO | 01C passo 4 | `check-templates-lock` |
| AUD-019 | MÉDIO | 00 U3/U4/U5 | Checks de caracterização + catraca |
| AUD-020 | MÉDIO | 00 (fakes), 01A (`check:security-bypass`), todas as etapas seguintes | `check:security-bypass` |
| AUD-021 | MÉDIO | 03 U5 | RUN-01, RUN-02 |
| AUD-022 | MÉDIO | 01A (medição no IN; troca por decisão do responsável) | `command-guard.log` + `check-prompt-authorization` |
| AUD-023 | ALTO | 01B (sandbox), 03 (worktree e rollback) | T-SBX-07, P-08 |

**Perguntas H1–H14** (texto completo na validação, seção 11):

| ID | Pergunta | Bloqueia |
| :--- | :--- | :--- |
| H1 | Tipo de chave de aprovação: `ed25519` com senha, `-sk`, ou os dois por escopo | 1B (unidade de aprovação) |
| H2 | Rede do host para MCP e Kiro até existir o proxy (risco do loopback) | 1B (perfis `mcp-net` e `agent-cli`) |
| H3 | `approval.grantsScopes` junto da spec, ou só frase e registro assinado | 1A (U1) |
| H4 | Lista do Playwright e hosts do `browser_navigate` | 1A (U3) |
| H5 | Remover o SDK `openai` ou atualizar a versão maior | 1C (passo 2) |
| H6 | Lançador do chat: recomendado ou obrigatório no IN | 1B (U7) |
| H7 | Valores padrão de `agents.limits` | 4 |
| H8 | `c8` como devDependency ou script próprio | 0 (U5) |
| H9 | Demandas reais e anonimização | 0 (U7), Final |
| H10 | Agentes do chat que perdem o `shell` já | 1A (U9) |
| H11 | Remover `docker`/`node`/`python` genéricos do `execSafe` | 1A (U5) |
| H12 | Restringir o `KIRO_CLI_BIN` | 1A (U8) |
| H13 | Fixar a versão do Playwright no `~/.kiro/settings/mcp.json` do usuário | 1A (U3, parte do alvo) |
| H14 | Reaprovação em lote das specs do IN | 1B (U6) |

Uma etapa com pergunta bloqueante sem resposta fica em `BLOCKED`. O agente **não escolhe** a alternativa.

## 6. Critérios globais de qualidade

1. `npm run check` com EXIT 0 ao fim de cada unidade e de cada etapa. A contagem e a lista de checks do `AGENTS.md` são atualizadas no mesmo commit que acrescenta o check.
2. `npm run typecheck` e `npm run build` com EXIT 0.
3. Nenhum check existente é removido ou enfraquecido. O `WeakenedBar` (`check:weakened`) continua ativo. Um teste marcado `@legacy` só pode ser **invertido** quando a etapa que corrige o comportamento correspondente estiver em execução, com o motivo registrado.
4. Comando novo entra em `docs/glossario.md` (o `check:cli` exige).
5. Nome de arquivo segue o `check:names` (`PascalCase.ts` para tipo/classe, `kebab-case` para script, sem português).
6. Um assunto por commit, com a medição no corpo (regra 5 do `AGENTS.md`).
7. Nenhum nome de produto em `src/` (`check:genericity`) nem nos docs de nível superior (`check:docs`).

## 7. Política de testes

1. **Determinismo:**
   - testes sem modelo pago usam o `FakeProvider` (PHASE-00 U1);
   - testes de MCP usam o `FakeMcpServer` (processo stdio real);
   - testes de CLI de agente usam o `FakeKiroCli` (binário de teste).
2. **Caracterização antes da mudança.** Todo módulo alterado numa etapa já precisa ter check de caracterização (PHASE-00). Sem ele, a etapa começa criando o check.
3. **Os quatro tipos para segurança:** positivo, negativo, contorno e regressão (plano, seção 16.5).
4. **Contorno só em ambiente isolado:**
   - `mktemp -d`;
   - `HARNESS_HOME` temporário;
   - segredos fictícios (`FAKE_SECRET=sk-fake-…`);
   - repositório git de fixture;
   - rede desligada quando o teste não precisa dela;
   - nunca contra o workspace real do usuário nem contra credenciais reais.
5. **Mutação negativa** em todo check novo: remover a lógica testada tem de reprovar o check.
6. **Cobertura** pela catraca por módulo (PHASE-00 U5). Não há meta global de porcentagem.
7. **Lentos fora do `check`:** `check:mutation` e `check:security-bypass` (criado na 1A) rodam a cada gate de etapa, não a cada commit.

## 8. Política de segurança

1. Toda mudança de segurança traz um teste de contorno que **reprova a versão anterior** e passa na nova.
2. Falha ao avaliar uma política para classe crítica (escrita remota, destrutivo, execução de comando não declarado, criação de agente) resulta em **bloqueio**.
3. Nenhum segredo real em teste, log, evidência ou documento. Os nomes de variáveis podem aparecer; os valores, nunca.
4. Política do alvo validada com zod `.strict()`. Campo desconhecido é erro.
5. Uma ação negada nunca é repetida por outro caminho dentro do harness (sem fallback permissivo).
6. Mudanças em hooks e agentes gerados (`HookSync`, `KiroAgentSync`) são validadas no alvo pelo `ai ops umbrella check`.

## 9. Política de rollback

1. **Por unidade:** um commit por unidade; a reversão é `git revert <commit>`. Não se usa `reset` nem força.
2. **Por controle:** todo controle novo nasce com bandeira no contrato do alvo (`mode: off|warn|enforce` ou equivalente) e padrão `warn` na primeira entrega ao IN, exceto a D3, que é remoção. A reversão operacional é trocar a bandeira, sem novo deploy.
3. **Alterações no alvo** (`.harness/context.json`, `.kiro/agents`, `.claude/settings.json`) são feitas só com backup datado (`*.bak-<etapa>-<data>`), como o IN já faz, e só com o diff aprovado pelo responsável.
4. **Dependências:** a reversão é restaurar o `package-lock.json` do commit anterior e rodar `npm ci`.
5. Cada spec de etapa tem a sua seção de rollback, com o passo exato.

## 10. Critérios de conclusão de uma etapa

Uma etapa só é `PASSED` quando **todos** os itens abaixo estão verdadeiros e registrados:

1. Todas as unidades da etapa implementadas, cada uma com o seu commit.
2. Os testes específicos da etapa passam, com saída real registrada.
3. Os testes negativos e de contorno passam, e o mutante correspondente reprova.
4. `npm run check`, `typecheck` e `build` com EXIT 0.
5. `check:mutation` e `check:security-bypass` (quando já existir) com EXIT 0.
6. A regressão relacionada, listada na spec, foi executada.
7. As evidências exigidas foram arquivadas (seção 12).
8. Os critérios de aceite da spec foram conferidos um a um, cada um com a evidência que o prova.
9. O gate de conclusão foi aprovado **por humano** e registrado no `IMPLEMENTATION_PROGRESS.md`.

**É proibido** marcar `PASSED` porque o código compilou, porque o modelo disse que terminou ou porque "o teste deve passar".

## 11. Regras obrigatórias para a implementação

1. Nunca implementar várias fases ao mesmo tempo.
2. Nunca avançar sem executar os testes da etapa.
3. Uma fase com teste crítico falhando não pode ser marcada como concluída.
4. Não esconder falhas, não ignorar testes e não reduzir critérios de aceite para aprovar uma etapa.
5. Não remover testes existentes para a suíte passar.
6. Não modificar módulos fora do escopo sem justificar e registrar no `IMPLEMENTATION_PROGRESS.md` (seção "Desvios de escopo").
7. Preservar a compatibilidade com os provedores existentes (OpenAI-compat, Claude, Kiro) e com os provedores de chat (Kiro, Cline; Claude Code quando instalado).
8. Usar o `FakeProvider` para testes determinísticos.
9. Isolar agentes que alterem código simultaneamente (worktree, a partir da Fase 5; antes disso, nada de escrita paralela).
10. Registrar evidências de cada execução.
11. Manter o histórico de etapas concluídas, bloqueadas e pendentes no `IMPLEMENTATION_PROGRESS.md`.
12. Não considerar a resposta do modelo como prova de execução.
13. Mudança de arquitetura descoberta durante a implementação é registrada como "Proposta de mudança" no progresso e avaliada **antes** de ampliar o escopo.
14. Mudanças de segurança incluem testes negativos e tentativas de contorno.
15. Falha de autorização, sandbox ou validação resulta em bloqueio, nunca em liberação permissiva.
16. O agente **não aprova** o próprio gate e não muda o estado de uma etapa para `PASSED`. Só o responsável faz isso, com nome e data.
17. Perguntas H pendentes não são respondidas pelo agente. A etapa ou unidade fica `BLOCKED`.

## 12. Evidências

- **Local:** `docs/implementation-evidence/<ETAPA>/<AAAA-MM-DD>-<unidade>/`. Os arquivos ficam versionados, sem segredos.
- **Conteúdo mínimo de cada unidade:**
  - `commands.txt`: comandos exatos, com o diretório;
  - `output.txt`: saída integral ou resumida, com o caminho do log completo;
  - `exit-codes.txt`;
  - `mutants.txt`: mutações aplicadas e o resultado;
  - `notes.md`: o que foi verificado e o que não foi (marcado `NÃO VERIFICADO`).
- **Por etapa:** `gate.md`, com a lista de critérios, a evidência de cada um e a decisão humana.
- **Cobertura:** relatório da catraca (PHASE-00 U5).
- **Benchmark:** `docs/implementation-evidence/benchmark/<data>/` (PHASE-00 U6 e FINAL).
- **Logs do IN** (que ficam fora do git da empresa): só resumo e contagem, nunca conteúdo de card.

## 13. Processo de liberação da próxima etapa

1. O agente conclui as unidades e coloca a etapa em `TESTING`.
2. O agente executa os testes e preenche o `gate.md` com evidência por critério. Se um critério crítico falhar, a etapa vai a `FAILED`, com o motivo, e volta a `IN_PROGRESS` após a correção.
3. O agente para e informa ao responsável: "PHASE-XX pronta para revisão do gate".
4. O responsável revisa e registra no `IMPLEMENTATION_PROGRESS.md`: `PASSED` (nome, data, comentário) ou `FAILED` (motivo).
5. Só então a etapa seguinte passa de `NOT_STARTED` a `READY`, se não houver H pendente, ou a `BLOCKED`, se houver.
6. O agente só inicia uma etapa `READY` quando o responsável pedir explicitamente.

## 14. Validação final e comparação de desempenho

Definida em `fases/FINAL-VALIDATION.md`. Ela compara o estado anterior com o final, usando:

- a versão do harness no commit base `2906edb` (fluxo antigo);
- a versão final (fluxo novo);
- as mesmas demandas, o mesmo commit base de cada repositório, as mesmas specs aprovadas e os mesmos verificadores;
- duas execuções por fluxo.

Os ganhos só são declarados com comparação válida. As pioras são reportadas.
