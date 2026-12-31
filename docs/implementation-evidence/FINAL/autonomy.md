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

**Modelo real (31/12/2026) — parcial**: com `--templates` mínimo (prompt do `code`
caiu de 28 425 para 1 082 chars), o **deepseek** respondeu o código em 3 chamadas
(~6,8 s, 1 iteração, `toolCalls=0`) e o stage concluiu — ver
`expansion-validation/r1-real-model-deepseek.md`. O que **não** foi medido: os
cenários S3/S6 com o Supervisor decidindo com modelo real (as decisões do Supervisor
são módulos determinísticos; o modelo entra na execução das etapas) e a escrita de
arquivo pelo plano interno (`toolCalls=0`: quem escreve é o chat / `--runner cline`).
