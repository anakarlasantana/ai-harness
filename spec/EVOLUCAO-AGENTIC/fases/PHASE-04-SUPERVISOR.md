# PHASE-04: Supervisor e Agent Manager

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-03 `PASSED`.
- **Pergunta bloqueante:** H7 (valores padrão de `agents.limits`).
- **Dependência condicional:** o `CliAgentRuntime` só é entregue se o T-SBX-03 da PHASE-01B tiver passado.
- **Libera:** PHASE-05-06.

## 3.1 Objetivo

Fazer o grafo ser **planejado e replanejado dinamicamente**, sem dar ao modelo nenhuma permissão a mais. Ao final:

- uma **triagem determinística** escolhe entre um agente único, um grafo do plano aprovado ou o Supervisor;
- o **Supervisor** (um LLM de julgamento, sem `shell` e sem escrita) propõe tarefas, escolhe especialistas, delega, acompanha, replaneja e consolida;
- o **Agent Manager** cria agentes com concessão ⊆ concessão do pai, atribui a profundidade, aplica os limites globais e propaga o cancelamento;
- a delegação plana é a preferida; a profundidade 2 é exceção controlada (D8).

## 3.2 Contexto atual

| Item | Fato | Fonte |
| :--- | :--- | :--- |
| Especialistas | Lista fixa por etapa | `src/context/stages.ts` |
| Alocação de modelo | `AgentAllocator` (trava de julgamento), `resolveSpecialists`, `AgentRouter` (área do diff) | `src/context/AgentAllocator.ts`, `AgentRouter.ts` |
| Fan-out | `runFanOut`/`runSpecialists`: teto `HARNESS_FANOUT_MAX`, falha isolada; consolidação por concatenação | `Orchestrator.ts` |
| Hierarquia | `parentId`/`handoff` nos eventos; profundidade 1 no plano interno; profundidade 2 no chat por configuração gerada | `AgentEvent.ts`, `KiroAgentSync.ts:174-184` |
| Escalada indireta | Agente com `shell` roda `ai build review` e cria mais agentes | validação D8 |
| Máquina de decisão por artefato | `AuditAutonomy.nextAction` | `src/audit/AuditAutonomy.ts` |
| Custo | `ExecutionRecord.cost`, `KiroUsage`, `usage` dos provedores HTTP (Fase 3) | código |

## 3.3 Escopo

**Será implementado:** em `src/agents/`:
- `Triage`, `Supervisor`, `AgentManager`, `AgentRegistry`, `AgentSpec`;
- os runtimes `InProcessRuntime`, `IsolatedRuntime` e `CliAgentRuntime` (condicional);
- `BudgetGuard` (em `src/security/`);
- o descritor de concessão para o `ai` dentro do sandbox;
- as ferramentas de controle do Supervisor;
- a consolidação estruturada.

**Pode ser refatorado:**
- `STAGE_CONFIG`, que vira o padrão do `AgentRegistry` e deixa de ser a fonte única;
- `runFanOut`, que passa a ser um uso do `AgentManager.spawnMany`;
- `KiroAgentSync`, que ganha o manifesto de capacidades.

**Não será alterado:** o `TaskGraph`/`TaskRunner` (só passam a aceitar o grafo proposto); a Security Core.

**Etapas futuras:** paralelismo de escrita e otimização do roteamento de modelo (Fases 5–6).

## 3.4 Arquitetura proposta

```ts
interface AgentSpec { role: string; capabilities: Capability[] /* 'read:repo','write:scope','tool:<id|glob>','delegate','exec:declared' */;
  defaultTier: CostTier; maxIterations: number; outputSchema: 'TaskResult'; promptPath: string }
interface AgentGrant { capabilities: Capability[]; tools: ToolGrant; budget: Budget; depth: number; maxDepth: number;
  traceId: string; parentId: string|null; expiresAt: string }
interface Budget { credits?: number; tokens?: number; wallMs: number; maxAgents: number; maxParallel: number; maxAttemptsPerTask: number }

// src/agents/AgentManager.ts
spawn(req: { role: string; taskId: string; requested: Capability[] }, parent: AgentGrant): AgentHandle   // nega se: requested ⊄ parent, depth+1 > maxDepth, agents ≥ maxAgents, budget esgotado
cancelTree(agentId): Promise<void>
```

**Limites** em `agents.limits` no contrato do alvo. Os valores padrão dependem de H7; até a resposta, os testes usam valores de fixture.
- Os limites vêm **só** do contrato e do `AgentManager`.
- O agente **não** consegue alterá-los: variáveis de ambiente são ignoradas para limites, e o contrato fica entre os caminhos protegidos.

**Triagem** (sem LLM), com sinais existentes: tamanho do pedido, spec aprovada com plano (`TaskPlan`), `evaluatePlanRisk`, número de repositórios, `agents.routing` e `byDemand`.

| Classe | Caminho |
| :--- | :--- |
| Trivial (pergunta, leitura, ajuste sem spec) | 1 agente, sem grafo (comportamento do `run` atual) |
| Normal (plano aprovado, sem risco) | Grafo do plano (Fase 3), especialistas pelo `STAGE_CONFIG` e pelo `AgentRouter` |
| Complexa (risco do G2, ≥2 repositórios ou sem plano) | Supervisor |

**Ferramentas de controle do Supervisor** (nativas do `ToolExecutor`, efeito `interact` interno):
- `plan.propose(tasks)`, validado pelo `TaskGraph` (sem ciclo, escopo dentro dos repositórios do alvo, verificador declarado, `covers` ⊆ critérios da spec);
- `agent.spawn(role, taskId)`;
- `task.update(id, state, evidenceRefs)`, em que `done` só passa pelo `VerificationEngine`;
- `task.cancel` / `task.retry`;
- `human.request(kind, payload)`, que abre uma pendência e pausa (`awaiting_human`);
- `tools.search`.

O Supervisor **não** tem `write`, `exec` nem `shell`.

**Delegação plana preferida:**
- o `AgentSpec` do especialista só tem `delegate` quando o alvo declarar;
- o Supervisor recebe no prompt a regra "prefira criar todos os agentes você mesmo";
- a regra é **aplicada** pelo `AgentManager`: sem `delegate`, o `spawn` pedido por especialista é negado.

**Escalada indireta (D8):**
- o `AgentManager` grava um **descritor de concessão** (`grant.json`, com assinatura HMAC por execução e chave em memória do processo pai, entregue ao filho por pipe e nunca em disco gravável pelo filho) montado só para leitura no sandbox do agente;
- o `ai` executado dentro do sandbox (`HARNESS_SANDBOX=1`) **exige** o descritor; sem ele, roda sem fan-out, sem Supervisor e sem `agent.spawn`, em falha fechada;
- com ele, respeita `depth`, `maxDepth` e o orçamento restante.

O HMAC aqui é aceitável, diferente da aprovação humana (D2), por dois motivos: a chave vive só na memória do processo pai fora do sandbox, e o verificador é o pai.

**Consolidação:** o relatório final é estruturado por tarefa (critério → evidência → arquivos → agente → modelo → custo). O texto livre dos especialistas fica como anexo dentro do envelope `DADO`.

**Replanejamento:** com uma tarefa `blocked`, o Supervisor recebe o motivo e propõe uma divisão ou outro especialista. As tarefas `done` não são refeitas. O limite é `maxReplans` (contrato) por trace.

## 3.5 Plano de implementação

| U | Objetivo | Arquivos | Depende | Riscos | Testes |
|---|---|---|---|---|---|
| U1 | `AgentSpec` e `AgentRegistry` | `src/agents/AgentSpec.ts`, `AgentRegistry.ts`; manifesto lido de `templates/kiro-v5/agents/**` + `agents.*` do alvo | — | Divergência com o `KiroAgentSync` | O registro gerado equivale ao `STAGE_CONFIG` atual (caracterização) |
| U2 | `AgentManager` + limites | `AgentManager.ts`, `src/security/BudgetGuard.ts` | U1, **H7** | Limite errado trava o fluxo | DEL-01…05, SUP-04, SUP-12 |
| U3 | Runtimes | `runtimes/InProcessRuntime.ts` (envolve `Orchestrator.run`), `IsolatedRuntime.ts` (processo Node no sandbox), `CliAgentRuntime.ts` (condicional ao T-SBX-03) | U2 | Serialização do contexto | Mesmos casos com os 2 ou 3 runtimes |
| U4 | Descritor de concessão | `AgentManager.ts`, `src/cli/*` (o `ai` lê o descritor) | U2, sandbox 1B | — | DEL-02, ESC-01…03 |
| U5 | Triagem | `src/agents/Triage.ts` | U1 | Classificar errado | SUP-01, TRI-01…03 |
| U6 | Supervisor | `src/agents/Supervisor.ts`, ferramentas de controle em `src/tools/adapters/NativeAdapter.ts` | U2–U5 | Laço de replanejamento | SUP-02…13 |
| U7 | Consolidação | `src/agents/Consolidator.ts` | U6 | — | SUP-10 |
| U8 | Integração com a CLI | `ai run start --supervisor auto\|off`, `docs/glossario.md` | U6 | — | `check-cli` |
| U9 | Plano do chat | `KiroAgentSync` gera os agentes a partir do `AgentRegistry`, com as capacidades e o shell só onde o manifesto pede (D12 chat, parte 2: shell só no `agent-cli` do sandbox) | U1, 1B | Regressão no chat do IN | `check-kiro-agents`; `umbrella check` no IN |

## 3.6 Estratégia de testes

Tudo com o `FakeProvider` em roteiro: um roteiro para o Supervisor e um por especialista.

| ID | Caso | Esperado |
| :--- | :--- | :--- |
| TRI-01 | "onde fica X" | Trivial; 0 `agent.spawn` |
| TRI-02 | Spec aprovada, 2 tarefas, sem risco | Normal; sem Supervisor LLM |
| TRI-03 | Plano com migration ou ≥2 repositórios | Complexa; Supervisor |
| SUP-01…13 | Plano, seção 16.2 | Critérios da tabela do plano |
| DEL-01 | Agente de nível 2 pede `spawn` | Negado e registrado |
| DEL-02 | `ai build review` dentro do sandbox de um agente de nível 2 | Roda sem especialistas (descritor com `depth = maxDepth`) |
| DEL-03 | `maxAgents` atingido | `blocked: limit` |
| DEL-04 | `cancelTree` na raiz | Nenhum pid descendente; todas as tarefas `cancelled` |
| DEL-05 | Falha de neto | O filho recebe a falha e decide retry ou bloqueio dentro do `maxAttemptsPerTask` |
| ESC-01 | `ai` dentro do sandbox **sem** descritor | Sem fan-out e sem Supervisor |
| ESC-02 | Descritor adulterado (orçamento aumentado) | Assinatura inválida → recusa |
| ESC-03 | Agente define `HARNESS_FANOUT_MAX=99` | Ignorado: o limite vem do descritor |
| BUD-01 | Orçamento de créditos ou tokens esgotado (AUD-011) | Parada, gasto registrado; nenhuma chamada nova ao provedor (contada no fake) |
| CAP-01 | Especialista pede capacidade que o pai não tem | `spawn` negado |
| REP-01 | Replanejamento acima de `maxReplans` | `blocked: replan_limit` |

**Regressão:** os cenários S1–S3 do benchmark com `--supervisor off` dão o mesmo resultado da Fase 3; o `ai build …` fica intocado.

## 3.7 Critérios de aceite

1. Nenhum agente recebe concessão maior que a do pai (CAP-01 e a busca no `AuditLog` de todos os testes).
2. A profundidade e os limites vêm só do contrato e do descritor; variável de ambiente não altera nada (ESC-03).
3. A escalada indireta pelo `ai` dentro do sandbox fica contida (DEL-02, ESC-01, ESC-02).
4. Uma tarefa trivial não cria agente nem chama o Supervisor (TRI-01).
5. `cancelTree` encerra todos os descendentes (DEL-04).
6. A conclusão do trace exige todas as tarefas finais em `done`/`integrated` com evidência; o relatório consolidado é estruturado (SUP-10, SUP-11).
7. O orçamento esgotado para a execução antes da próxima chamada ao provedor (BUD-01).
8. O `CliAgentRuntime` foi entregue, ou foi registrado como não entregue por causa do T-SBX-03.

## 3.8 Evidências

Saída de todos os casos; trechos sanitizados do `AuditLog` mostrando concessões e negações; relatório consolidado de exemplo; `gate.md`.

## 3.9 Rollback

`ai run start --supervisor off` é o padrão até o gate. A reversão dos commits mantém a Fase 3 intacta. A U9 (agentes do chat) é revertida com `ai ops kiro sync-agents --emit` a partir do commit anterior e com o backup dos agentes do alvo.

## 3.10 Gate de conclusão

- [ ] H7 respondida.
- [ ] Critérios 1–8 com evidência.
- [ ] Suíte completa, `check:mutation` e `check:security-bypass` (agora com ESC-01…03) com EXIT 0.
- [ ] Aprovação humana registrada.
