# PHASE-03: Task Runtime

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-02 `PASSED`.
- **Perguntas bloqueantes:** nenhuma.
- **Na saída:** avaliar os critérios da D10 (LangGraph), sem adotar automaticamente.
- **Libera:** PHASE-04.

## 3.1 Objetivo

Executar trabalho como um **grafo de tarefas persistido**. Cada tarefa tem:
- dependências;
- estado com transições válidas;
- critério de conclusão verificável;
- worktree própria quando escreve;
- checkpoint;
- retomada, retry e cancelamento.

Ao final, um plano aprovado (`tarefas.md`/`tasks.md`) roda como grafo linear com o mesmo resultado do fluxo atual. Nenhuma tarefa chega a `done` sem evidência verificada por código. Os arquivos alterados são o diff real da worktree, não um texto do modelo. Isso fecha AUD-016 (parte de checkpoint, isolamento e rollback), AUD-021 e AUD-023 (recuperação).

**Paralelismo de escrita fica fora desta fase.** Aqui só uma tarefa que escreve roda por vez. O paralelismo é da Fase 5.

## 3.2 Contexto atual

| Item | Fato | Fonte |
| :--- | :--- | :--- |
| Plano | `parseTaskPlan` lê `escopo`, `fronteira`, `cobre`, `wave`, `depende`, `sha`; só valida | `src/spec/TaskPlan.ts` |
| Estado | `ExecutionMemory` grava a tarefa atômica e em fila; um registro por comando | `src/memory/ExecutionMemory.ts` |
| Conclusão | `Orchestrator` → `done` em texto; `filesTouched: []`; arquivos extraídos por regex da resposta | `Orchestrator.ts:169-235`, `command-registry.ts:521` |
| Verificação | `QALoop` (lint/test reais), `ai verify ready`, portão de auditoria, `CaseResults` (evidência obrigatória) | `engine/QALoop.ts`, `cli/verify-commands.ts`, `audit/*` |
| Worktree | Só temporária, para baseline | `engine/BaselineCompare.ts` |
| Proteção da árvore suja | `fix-commands.ts:124` | código |
| Cancelamento | Só sinal do processo; provedores sem `AbortSignal` (o Kiro ganha na 1B) | código |
| Alvo multi-repositório | Raiz sem `.git` no IN; repositórios filhos | validação 2 |

## 3.3 Escopo

**Será implementado:**
- `src/runtime/` com `TaskGraph`, `TaskStore`, `WorkspaceManager`, `CheckpointManager` e `VerificationEngine`;
- os comandos `ai run start|status|resume|cancel|rollback`;
- `signal` e `usage` opcionais no `LLMProvider` (OpenAI e Claude passam a ler o `usage` da resposta);
- o `TaskResult` estruturado (zod).

**Pode ser refatorado:**
- `ExecutionMemory` (o novo armazenamento reaproveita o `writeAtomic`);
- `QALoop`, que vira um verificador do `VerificationEngine`.

**Não será alterado:**
- `ai build …`, que continua como está e serve de comparação no benchmark;
- o Supervisor (Fase 4): aqui o grafo vem do plano aprovado e não é replanejado por LLM.

**Etapas futuras:** paralelismo de escrita e integração com conflitos (Fase 5); replanejamento (Fase 4).

## 3.4 Arquitetura proposta

```ts
type TaskState = 'pending'|'ready'|'running'|'verifying'|'retry'|'blocked'|'awaiting_human'|'done'|'cancelled'|'integrated'|'rolled_back';
interface TaskNode { id: string; goal: string; dependsOn: string[]; scope: string[] /* globs, de TaskPlan.escopo */;
  boundary: 'produto'|'teste'; covers: string[]; repos: string[]; verifier: VerifierSpec; maxAttempts: number;
  state: TaskState; attempts: number; agent?: { persona: string; model?: string }; worktrees?: Record<string,string>;
  result?: TaskResult; evidence: Evidence[]; blockedReason?: string; updatedAt: string }
interface VerifierSpec { commands: string[] /* ids de security.commands */; requireDiffInScope: boolean; requireCoverage?: string[] /* CA ids */ }
const TaskResult = z.object({ status: z.enum(['completed','failed','needs_input']), summary: z.string().max(4000),
  claims: z.array(z.object({ criterion: z.string(), evidenceRef: z.string() })), questions: z.array(z.string()).max(5) }).strict()
interface Evidence { kind: 'command'|'diff'|'artifact'; ref: string; ok: boolean; at: string; sha?: string }
```

**Transições válidas** (qualquer outra lança erro):

```
pending → ready          (todas as dependências em done ou integrated)
ready → running          (spawn do agente)
running → verifying      (TaskResult recebido)
running → awaiting_human (needs_input)
awaiting_human → running (aprovação ou resposta registrada)
running → cancelled
verifying → done         (verificador ok + diff dentro do escopo)
verifying → retry
retry → running          (attempts < maxAttempts)
verifying → blocked      (attempts esgotadas)
done → integrated        (nesta fase: a branch da tarefa vira a branch de integração; sequencial)
integrated → rolled_back
blocked → pending        (só por ação humana nesta fase)
```

**Verificação.** A tarefa só vai a `done` se:
1. os comandos do verificador passam **na worktree da tarefa** (`execSafe` declarado, no sandbox);
2. o diff da worktree (`DiffSource`/`ChangePacket`) toca só caminhos dentro do `scope`;
3. cada `claims[].evidenceRef` aponta para um artefato existente e mais novo que o início da tentativa.

O texto do modelo **nunca** vale como evidência.

**Workspace:**
- `WorkspaceManager.prepare(trace, task, repos)` cria, para cada repositório tocado:
  ```
  git -C <repo> worktree add <HARNESS_HOME>/worktrees/<target>/<trace>/<task>/<repo> -b harness/<trace>/<task> <base>
  ```
  onde `<base>` é a branch `harness/<trace>/integration`, criada a partir do `HEAD` do usuário no `ai run start`.
- A árvore do usuário **não** é tocada. Se ela estiver suja, o `start` registra o estado (hash de `git status --porcelain` e `git diff`) e segue, porque as worktrees partem do `HEAD`. O conteúdo não commitado do usuário fica fora do trabalho do harness e intocado.

**Checkpoint:**
- a cada transição, `TaskStore` grava `<HARNESS_HOME>/runs/<target>/<trace>/graph.json` de forma atômica, com o `HEAD` de cada worktree;
- no `start`, `refs/harness/checkpoints/<trace>/start` aponta para o `HEAD` do usuário em cada repositório (`git update-ref`, sem alterar índice nem árvore).

**Retomada (`ai run resume`):**
- tarefa `running` sem processo vivo (pid registrado + `kill -0`) volta a `ready`;
- se a worktree tiver diff, vai direto para `verifying`;
- `done` e `integrated` nunca reexecutam.

**Cancelamento (`ai run cancel <trace> [task]`):**
- `AbortController` por tarefa, ligado ao provedor (`signal`), ao `ToolExecutor` (`ctx.signal`) e ao processo do sandbox (grupo de processos);
- a tarefa vai a `cancelled` e a worktree é preservada para inspeção.

**Rollback (`ai run rollback <trace> <task>`):**
- antes da integração, remove a worktree e a branch da tarefa;
- depois, faz `git revert` do commit da tarefa na branch de integração;
- nunca usa `reset` nem força.

**Persistência:** só arquivo JSON local. Sem dependência nova.

## 3.5 Plano de implementação

| U | Objetivo | Arquivos | Depende | Riscos | Testes |
|---|---|---|---|---|---|
| U1 | `TaskGraph` e transições | `src/runtime/TaskGraph.ts` | — | — | Tabela de transições (todas as válidas e uma amostra das inválidas); ciclo de dependência reprova na construção |
| U2 | `TaskStore` (checkpoint) | `src/runtime/TaskStore.ts` (reaproveita `writeAtomic`) | U1 | Gravações concorrentes | Morte do processo no meio da gravação → o grafo legível é o anterior |
| U3 | Plano → grafo | `src/runtime/PlanToGraph.ts` | `TaskPlan` | Plano do Kiro (`tasks.md`) sem `wave` | Fixture `tarefas.md` e `tasks.md` geram o mesmo grafo esperado |
| U4 | `WorkspaceManager` | `src/runtime/WorkspaceManager.ts` | — | Alvo multi-repositório; `node_modules` por worktree **[HIPÓTESE de custo]** | P-08, P-11, P-13 |
| U5 | `VerificationEngine` | `src/runtime/VerificationEngine.ts`, `QALoop.ts` | U4 | Verificador fraco declarado (o `WeakenedBar` continua) | SUP-11 (adaptado): o fake diz "pronto" sem evidência → não vai a `done` |
| U6 | `signal` e `usage` nos provedores | `LLMProvider.ts`, `OpenAIProvider.ts`, `ClaudeProvider.ts`, `KiroProvider.ts` | — | Compatibilidade (campos opcionais) | `check-*-provider`: `usage` lido; cancelamento interrompe o `fetch` e o processo |
| U7 | Execução sequencial do grafo | `src/runtime/TaskRunner.ts` (usa `AgentRuntime` = `Orchestrator.run` com `ToolExecutor` e concessão da tarefa) | U1–U6 | — | P-03, P-12; cenário S2 |
| U8 | Comandos `ai run` | `src/cli/run-commands.ts`, `docs/glossario.md` | U7 | Superfície do CLI (`check:cli`) | `check-cli`; `run status --json` |
| U9 | Rollback por tarefa | `CheckpointManager.ts` | U4, U7 | Revert com conflito → `blocked` com o motivo | P-10 |

## 3.6 Estratégia de testes

Repositórios git de fixture em `mktemp -d`, `FakeProvider` com roteiro e verificadores que são scripts da fixture.

| ID | Caso | Esperado |
| :--- | :--- | :--- |
| P-03 | A→B; A falha | B não começa; A `blocked`; B `pending` |
| P-06 | SIGINT no meio | Nenhum processo restante; `graph.json` com estado coerente |
| P-08 | Escrita do agente | Aparece só na worktree da tarefa; `git status` do usuário inalterado (hash antes e depois) |
| P-10 | Rollback da tarefa 2 de 3 | 1 e 3 preservadas; revert registrado; árvore do usuário intocada |
| P-11 | Árvore do usuário suja | Os arquivos não commitados do usuário ficam byte a byte iguais |
| P-12 | `kill -9` no harness durante `running` | `resume` continua; `done` não reexecuta; o roteiro do fake confirma o número de chamadas |
| P-13 | Raiz sem `.git` com 2 repositórios | Worktree por repositório; o verificador roda em cada um |
| RUN-01 | Diff fora do `scope` | `verifying → retry` com o motivo `out_of_scope` |
| RUN-02 | `claims` com `evidenceRef` inexistente ou antiga | Não aceito |
| RUN-03 | Transição inválida forçada | Lança erro e não grava |
| RUN-04 | Plano aprovado do IN (cópia anonimizada em fixture, só a gramática) | Grafo gerado igual ao esperado |
| RUN-05 | `needs_input` | `awaiting_human`; retomada só com resposta registrada pela CLI (TTY) |
| RUN-06 | Cancelar tarefa com ferramenta em curso | `ToolExecutor` devolve `cancelled`; o `FakeMcpServer` recebe o cancelamento ou o processo é encerrado |

**Regressão:** `ai build code|review|qa` com o `FakeProvider` produz o mesmo trace e o mesmo custo que na PHASE-00. A suíte completa, `check:mutation` e `check:security-bypass` também passam.

## 3.7 Critérios de aceite

1. As tarefas só vão a `done` com verificador ok, diff dentro do escopo e evidências existentes (RUN-01, RUN-02, U5).
2. A árvore de trabalho do usuário fica idêntica (hash de `git status --porcelain` + `git diff` + arquivos não rastreados) antes e depois de `ai run start … && ai run rollback` (P-08, P-11).
3. A retomada após `kill -9` não reexecuta `done` (P-12).
4. O cancelamento encerra todos os processos descendentes da tarefa em menos de 5 s, medido no teste (P-06, RUN-06). O valor é o teto usado no teste, não uma meta de desempenho.
5. `filesChanged` da tarefa é o diff real da worktree. Nenhum uso de `extractFilesFromText` no caminho do `ai run` (busca estática).
6. `ai build …` continua com o comportamento da linha de base (regressão).
7. O relatório da D10 foi preenchido (seção 3.10).

## 3.8 Evidências

- Saída de P-03…P-13 e RUN-01…06.
- Exemplo de `graph.json` sanitizado.
- Hashes da árvore do usuário antes e depois.
- `d10-assessment.md`.
- `gate.md`.

## 3.9 Rollback

- `ai run` é um caminho novo; reverter os commits da fase o remove sem afetar `ai build`.
- As worktrees e as refs `refs/harness/*` criadas nos testes ficam em fixtures temporárias.
- No uso real, `ai run cleanup <trace>` (U8) remove as worktrees e as branches `harness/*` do trace, com confirmação humana.

## 3.10 Gate de conclusão

- [ ] Critérios 1–7 com evidência.
- [ ] Suíte completa, `check:mutation` e `check:security-bypass` com EXIT 0.
- [ ] **Avaliação da D10** em `docs/implementation-evidence/PHASE-03/d10-assessment.md`. Para cada critério, registrar o valor medido:
  1. linhas de código de grafo, checkpoint e retomada (sem testes);
  2. necessidade de subgrafo, de voltar no tempo ou de edição de estado em execução;
  3. defeitos de concorrência ou retomada (os encontrados nos testes desta fase, já que ainda não há 60 dias de produção);
  4. compatibilidade atual do LangGraph JS com o zod em uso, verificada na documentação;
  5. protótipo do cenário S3: **não é obrigatório**. Se não for feito, registrar "não medido".

  A recomendação é adotar se ≥3 critérios valerem, senão não adotar. A decisão é humana e **não** introduz dependência nesta fase.
- [ ] Aprovação humana registrada.
