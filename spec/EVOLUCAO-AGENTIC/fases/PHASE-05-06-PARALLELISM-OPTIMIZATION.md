# PHASE-05-06: Paralelismo, integração e otimização

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-04 `PASSED`.
- **Perguntas bloqueantes:** nenhuma.
- **Libera:** FINAL-VALIDATION.

Esta spec cobre duas partes **sequenciais**, cada uma com o seu próprio gate interno:
- **Parte 5:** paralelismo e integração.
- **Parte 6:** otimização.

A Parte 6 só começa com o gate da Parte 5 aprovado e registrado.

## 3.1 Objetivo

- **Parte 5:**
  - executar em paralelo as tarefas independentes do grafo, inclusive as que escrevem, cada uma na sua worktree;
  - integrar numa branch única, com um commit por tarefa, detecção de conflito, devolução ao agente e rollback por tarefa;
  - fechar AUD-016 (isolamento paralelo).
- **Parte 6:**
  - reduzir chamadas, contexto, latência e custo sem perder segurança nem qualidade;
  - roteamento de modelo por complexidade (`ModelRouter`), provedor por tarefa, orçamento aplicado, descoberta de ferramenta com carregamento sob demanda e contexto mínimo com envelope;
  - medir tudo contra a linha de base da PHASE-00.

## 3.2 Contexto atual

| Item | Fato | Fonte |
| :--- | :--- | :--- |
| Pool com teto | `runFanOut`/`runSpecialists` (será `AgentManager.spawnMany`) | `Orchestrator.ts`, PHASE-04 |
| Worktree por tarefa | Sequencial (PHASE-03) | PHASE-03 |
| Gramática de escopo | `TaskPlan.escopo` (globs) | `src/spec/TaskPlan.ts` |
| Provedor | Um por sessão (`buildSession`); `providerByStage` existe | `command-registry.ts:101-121`, `LocalContextLoader.ts:42` |
| Modelo | `AgentAllocator` (byStage, byDemand, trava de julgamento) | `src/context/AgentAllocator.ts` |
| Contexto | `ContextAssembler` + `KnowledgeRouter`/`GraphContext` (orçamento de tokens do grafo) | `src/context/*` |
| Kiro | `spawn` assíncrono desde a 1B, o que permite paralelismo real | PHASE-01B U4 |

## 3.3 Escopo

**Parte 5, será implementado:**
- `IntegrationManager`;
- execução paralela das tarefas `ready` até `maxParallel`;
- aviso de sobreposição de escopo no `TaskGraph.validate`;
- conflito → `needs-rebase` devolvido ao agente da tarefa;
- verificação pós-integração.

**Parte 6, será implementado:**
- `ModelRouter`;
- `BudgetGuard` aplicado por tarefa e por agente;
- `ToolDiscovery` com carregamento sob demanda dos esquemas (o modelo recebe só o índice e a ferramenta `tools.search`);
- integração com o *tool search* nativo do provedor quando houver, ligada por bandeira;
- compressão de histórico do agente (resumo determinístico de ferramentas antigas: hash + resumo do `ToolExecutor`);
- o benchmark comparativo.

**Não será alterado:** a Security Core; os critérios de verificação; o `ai build …`.

**Etapas futuras:** proxy de saída de rede (depende de H2 da 1B); reavaliação do LangGraph (já decidida na Fase 3).

## 3.4 Arquitetura proposta

**Parte 5, integração:**

```
harness/<trace>/integration  ← base de todas as worktrees da onda
para cada tarefa done (em ordem topológica, depois por conclusão):
  1. rebase da branch da tarefa sobre a integração atual, na worktree da tarefa
     (rebase na branch PRIVADA do harness; a branch do usuário nunca é reescrita)
  2. conflito → abortar o rebase; estado needs_rebase; o agente da tarefa recebe o conflito (arquivos e trechos) e resolve
  3. verificador da tarefa de novo sobre o resultado
  4. merge --no-ff na integração (um commit por tarefa, mensagem com taskId e evidências)
  5. verificador de integração (commands do contrato) → falha: revert do merge e tarefa em blocked
entrega: a branch de integração; a aplicação na branch do usuário é ação humana (escopo commit/push)
```

**Prevenção:** tarefas com `scope` sobreposto não são colocadas na mesma onda. O `TaskGraph` cria uma dependência implícita e a registra.

**Parte 6, ModelRouter:**

```ts
route(task: TaskNode, role: AgentSpec, budget: Budget): { provider: ProviderKind; model: string; effort?: string; fallbacks: string[] }
// entrada: AgentAllocator (byStage/byDemand/trava), AgentRouter (área), classe da triagem, orçamento restante
// regra: julgamento nunca desce para fast; lição incompleta impede fast em code (comportamento atual preservado)
```

A troca de modelo passa a usar a classe do `RetryPolicy` (`model_not_found`, `rate_limit`, `billing`), substituindo o `isModelLevelFailure` por substring.

## 3.5 Plano de implementação

| U | Parte | Objetivo | Arquivos | Testes |
|---|---|---|---|---|
| U1 | 5 | Escalonador paralelo | `src/runtime/TaskRunner.ts` | P-01, P-02, P-04, P-05 |
| U2 | 5 | Sobreposição de escopo | `TaskGraph.ts` | PAR-01 |
| U3 | 5 | `IntegrationManager` | `src/runtime/IntegrationManager.ts` | P-07, P-09, PAR-02, PAR-03 |
| U4 | 5 | Rollback na integração | `CheckpointManager.ts` | P-10 em paralelo |
| U5 | 6 | `ModelRouter` + provedor por tarefa | `src/agents/ModelRouter.ts`, `command-registry.ts` / `TaskRunner` | MR-01…04 |
| U6 | 6 | `BudgetGuard` aplicado | `src/security/BudgetGuard.ts` | BUD-01 (PHASE-04) em paralelo; BUD-02 |
| U7 | 6 | Descoberta sob demanda | `ToolDiscovery.ts`, provedores (bandeira `toolSearch.native`) | T-01, OPT-01 |
| U8 | 6 | Compressão de histórico | `src/agents/HistoryCompactor.ts` | OPT-02, OPT-03 |
| U9 | 6 | Benchmark comparativo | `scripts/bench-harness.mjs` | Seção 3.6 |

## 3.6 Estratégia de testes

| ID | Caso | Esperado |
| :--- | :--- | :--- |
| P-01 | 3 tarefas independentes, latência fixa no fake | Tempo total menor que a soma; registrar o fator medido |
| P-02 | `maxParallel=2` | Nunca 3 em `running` (amostragem dos eventos) |
| P-04 | 1 de 3 falha | 2 integram; o relatório mostra a falha |
| P-05 | Um agente trava | `cancelled: timeout`; os outros seguem |
| P-07 | 2 tarefas editam a mesma linha | A 2ª vai a `needs_rebase`; nenhuma alteração perdida (conteúdo final contém as duas intenções ou a 2ª está `blocked` com o motivo) |
| P-09 | Integração | 1 commit por tarefa; verificador de integração executado |
| P-10 | Rollback de 1 tarefa em 3 integradas | As outras 2 preservadas |
| PAR-01 | Escopo sobreposto | Ondas separadas; dependência implícita registrada |
| PAR-02 | Branch do usuário | Nunca reescrita (hash do ref antes e depois) |
| PAR-03 | Verificador de integração falha | Revert do merge; tarefa `blocked` |
| MR-01 | Julgamento com orçamento baixo | Não desce para `fast` (trava preservada) |
| MR-02 | Erro `model_not_found` | Reserva usada; `auth` não troca |
| MR-03 | Provedor por tarefa (fake A, fake B) | Cada tarefa chama o seu |
| MR-04 | Lição incompleta + `code` | Não desce para `fast` |
| BUD-02 | Orçamento por agente em paralelo | A soma não ultrapassa o orçamento do trace |
| OPT-01 | Catálogo com 200 ferramentas falsas | O prompt inicial contém só o índice; o esquema completo entra após `tools.search` |
| OPT-02 | Histórico longo | A mensagem enviada ao provedor fica abaixo do teto configurado; o resultado antigo vira hash + resumo |
| OPT-03 | Compressão não pode remover a evidência | Os `evidenceRef` continuam resolvíveis |
| SEC-PAR | Todos os casos do `check:security-bypass` com `maxParallel>1` | Mesmo resultado que em série |

**Benchmark (U9):** os cenários S1–S6 da PHASE-00 com os mesmos roteiros e latências, comparando:
- linha de base (PHASE-00);
- Fase 4 com `maxParallel=1`;
- Fase 5–6.

Métricas: mediana e p90 de tempo total e por tarefa, número de chamadas ao modelo, tokens (provedores HTTP falsos devolvem `usage` fixo por chamada; é um número sintético, rotulado como tal), número de agentes, sobrecarga de coordenação (tempo de Supervisor + integração ÷ total), taxa de falha e de retrabalho no roteiro com falhas.

## 3.7 Critérios de aceite

**Parte 5:**
1. P-01, P-02, P-04, P-05, P-07, P-09, P-10, PAR-01…03 e SEC-PAR passam.
2. A branch do usuário e a árvore de trabalho ficam intocadas.
3. Nenhuma alteração perdida em conflito.

**Parte 6:**
1. MR-01…04, BUD-02 e OPT-01…03 passam.
2. O relatório do benchmark mostra, para cada cenário, os três valores e a diferença.
3. Uma piora em qualquer métrica aparece escrita no relatório, sem omissão.
4. A trava de julgamento e a de lição incompleta continuam valendo (MR-01, MR-04).
5. Nenhum teste de segurança mudou de resultado.

## 3.8 Evidências

Saída dos testes; `docs/implementation-evidence/benchmark/<data>/` com os dados brutos e o relatório; `gate-part5.md` e `gate-part6.md`.

## 3.9 Rollback

- `agents.limits.maxParallel: 1` volta ao sequencial da Fase 3/4 sem reverter código.
- `toolSearch.native: false` e `history.compaction: false` desligam as otimizações.
- `git revert` por unidade.

## 3.10 Gate de conclusão

- [ ] Gate da Parte 5 aprovado e registrado antes de iniciar a Parte 6.
- [ ] Critérios das Partes 5 e 6 com evidência.
- [ ] Suíte completa, `check:mutation` e `check:security-bypass` com EXIT 0.
- [ ] Aprovação humana registrada.
