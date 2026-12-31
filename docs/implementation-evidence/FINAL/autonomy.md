# Autonomia e capacidade do Supervisor — FINAL (6.3)

Cenários determinísticos com `FakeProvider`/executor injetado (o que roda no `npm run check`).

| Capacidade | Cenário | Prova (check) | Estado |
| :--- | :--- | :--- | :--- |
| Entender e decompor | S3 complexo | `check-supervisor` (plan.propose válido; recusa inválido com motivo) | ✅ |
| Dependências | S4 | `check-task-graph` + `check-task-runner` (B não começa sem A) | ✅ |
| Escolher especialistas | S3 com área roteada | `check-agent-registry` (papéis/especialistas do STAGE_CONFIG) + `AgentRouter` (existente) | ✅ |
| Decidir quando delegar | S1 e S3 | `check-triage` (TRI-01 trivial 0 spawn; complex → supervisor) | ✅ |
| Paralelismo | S3/S4 | `check-task-runner-parallel` (P-01/02/04/05) | ✅ |
| Ferramentas | S5 | `check-tool-discovery-ondemand` (OPT-01) + `check-tool-permission` | ✅ |
| Recuperação e replanejamento | S6 | `check-supervisor` (REP-01 replan_limit); `check-task-runner` (retry) | ✅ |
| Integração | S3 | `check-integration-manager` (1 commit por tarefa; P-09) | ✅ |
| Comprovar a conclusão | Todos | `check-consolidator` (SUP-10/11; relatório por tarefa) | ✅ |

## Observação honesta
Os cenários rodam com provider/executor injetado (determinístico).

**Modelo real (31/12/2026) — teste completo com deepseek** (prompt cheio): **S1**
(1 tarefa — 4–5 iterações, **6 tool calls** reais de `repo_map`/`tools_search`),
**S3** (5 tarefas, 2 independentes, `--parallel 2` — **5/5 `done`**, `allFinal`, 29
requests, 160 255 tokens in / 9 234 out) e **S6** (falha forçada → `blocked` com
`attempts=2`; a `done` não reexecuta) — ver
`expansion-validation/r1-real-model-complete.md`. O teste também achou 2 bugs
(corrigidos): `McpManager.start()` sem servidor MCP descartava as tools nativas
(`tools: 0` → DSML em texto) e `stripToolArtifacts` deixava tag DSML órfã.
**Aberto (R7)**: o `Supervisor` não é instanciado em nenhum fluxo de CLI — as
decisões dele (propor plano, delegar, replan) seguem provadas só por check; em S6 o
retry acontece e o replanejamento não.
