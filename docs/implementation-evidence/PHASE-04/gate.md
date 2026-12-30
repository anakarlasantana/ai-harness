# Gate — PHASE 04 (Supervisor e Agent Manager)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades (spec 3.5)

| U | Entrega | Estado |
|---|---|---|
| U1 | `AgentSpec` + `AgentRegistry` (caracterização do STAGE_CONFIG) | ✅ |
| U2 | `AgentManager` + `BudgetGuard` (limites; valores de FIXTURE — H7 pendente) | ✅ |
| U3 | runtimes: `InProcessRuntime`, `IsolatedRuntime`, `CliAgentRuntime` (não entregue: T-SBX-03) | ✅ |
| U4 | descritor de concessão (HMAC; ESC-01/02/03, DEL-02) | ✅ |
| U5 | `Triage` (determinística, sem LLM) | ✅ |
| U6 | `Supervisor` (plan.propose/spawn/replan; sem write/exec) | ✅ |
| U7 | `Consolidator` (relatório estruturado; anexo em DADO) | ✅ |
| U8 | `ai run start --supervisor auto|off` + glossário | ✅ |
| U9 | plano do chat: capacidades → tools (KiroAgentSync) | ✅ |

## Critérios de aceite (spec 3.7)

1. Nenhum agente recebe concessão maior que a do pai — ✅ `check-agent-manager` (CAP-01)
   e `check-supervisor` (SUP-04).
2. Profundidade e limites vêm só do contrato/descritor; env não altera — ✅
   `check-agent-manager` (ESC-03: HARNESS_FANOUT_MAX=99 ignorado).
3. A escalada indireta pelo `ai` no sandbox fica contida — ✅ `check-grant-descriptor`
   (ESC-01 falha fechada sem descritor; ESC-02 adulterado; DEL-02 depth).
4. Uma tarefa trivial não cria agente nem chama o Supervisor — ✅ `check-triage` (TRI-01).
5. `cancelTree` encerra todos os descendentes — ✅ `check-agent-manager` (DEL-04).
6. A conclusão do trace exige todas as tarefas finais em done/integrated; relatório
   estruturado — ✅ `check-consolidator` (SUP-10/11).
7. O orçamento esgotado para a execução antes da próxima chamada — ✅ `check-agent-manager`
   + `BudgetGuard.exhausted()` (BUD-01/SUP-12).
8. `CliAgentRuntime` entregue, ou registrado como não entregue pelo T-SBX-03 — ✅
   registrado como NÃO ENTREGUE (`check-agent-runtimes`).

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` | **121 `tudo ok`, 0 `FALHOU`** | `docs/implementation-evidence/PHASE-04/final-check-output.txt` |
| `check-agent-registry` | 7 ok + mutante | `.../U1-agent-registry/` |
| `check-agent-manager` | 13 ok + mutante | `.../U2-agent-manager/` |
| `check-agent-runtimes` | 6 ok | `.../U3-runtimes/` |
| `check-grant-descriptor` | 7 ok | `.../U4-grant-descriptor/` |
| `check-triage` | 6 ok | `.../U5-triage/` |
| `check-supervisor` | 8 ok | `.../U6-supervisor/` |
| `check-consolidator` | 7 ok | `.../U7-consolidator/` |
| `check-run-cli` | 4 ok (supervisor auto) | `.../U8-cli-supervisor/` |
| `check-kiro-agents` | verde (U9) | `.../U9-chat-capabilities/` |

## Pendências (a decidir no gate)

- **H7 (bloqueante, NÃO RESPONDIDA)** — valores padrão de `agents.limits`
  (`maxDepth`, `maxAgents`, `maxParallel`, orçamento). Os testes usam **valores de
  FIXTURE** (spec 3.4). Sem a resposta, os padrões de produção não estão fixados.
- O Supervisor e o `AgentManager` não estão ligados ao laço real do `Orchestrator`
  no `npm run check` (precisam do provider real/crédito); o caminho está coberto
  com `runAgent`/executor injetados.
- `check:security-bypass` (agregador) não criado como script próprio (ESC-01…03 estão
  em `check-grant-descriptor`).
- `CliAgentRuntime` não entregue (T-SBX-03 — HIPÓTESE de SSO real).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("pode seguir"). U1–U9; 8 critérios fechados; 121 `tudo ok`. **H7 NÃO RESPONDIDA**: os valores padrão de `agents.limits` seguem os de fixture (a decisão fica para a Fase 5-6 / antes do uso em produção). `CliAgentRuntime` não entregue (T-SBX-03). |
