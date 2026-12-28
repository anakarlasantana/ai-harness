# Plano de Testes — OFF-002 (Escritório 3D fiel: etapa, demanda, subagentes e modelo reais)

**Título:** Escritório 3D fiel: etapa, demanda, subagentes e modelo reais
**Tipo de demanda:** Improvement
**Fontes:** validacao de 28/12/2026 da sessao Kiro b5e2d2be no /api/state do agent-office-3d

## 1. Testabilidade

Funcoes puras do `OfficeBridge` (`toOfficePayload`, `hookEventOf`, `toOfficeEnvelope`) e do
`OfficeHarness` (`officeHarnessPayload`), o leitor do `/api/state` (`officeState`), e o hook
(`HarnessHook`) com `gravarEvento` injetado. Nenhum modelo e chamado; o office real nao e
tocado (AGENT_OFFICE_HOME inexistente; `--state` lê arquivo).

## 2. Requisitos consolidados

| ID | Requisito |
| :--- | :--- |
| CA-1 | `flow@` nao cria sessao nem `StopFailure` (alerta -> `Notification policy_alert`) |
| CA-2 | main leva `agent_name`=etapa e `agent_role`=persona |
| CA-3 | subagente leva agent_name/agent_role=persona, model real, currentTask `<demanda> · <etapa>` |
| CA-4 | `session_title` = `<projeto> · <demanda>` (<= 80) |
| CA-5 | `model=auto` omitido |
| CA-6 | chat sem sessao -> `chat_<projeto>` |
| CA-7 | `ai ops office state` imprime tabela e reprova fidelidade quebrada |
| CA-8 | docs: tabela de traducao e limites do office |
| CA-9 | subagente conclui (done/SubagentStop) e sai do office |
| CA-10 | subagente ativo mostra currentTask e model |

## 3. Casos de teste

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | `flow@readiness-*` (done) -> payload null | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-002 | `flow@` + `alerta:escrita-sem-spec` -> `Notification policy_alert`, sem error_kind | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-003 | main `squad=code` -> `agent_name=code`, `agent_role=harness-orchestrator` | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-004 | delegaçao -> `SubagentStart` com `tool_name=Agent`, `description="73736 · code"`, `model` real | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-005 | `session_title` = `IN · 73736` (<= 80) | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-006 | `model=auto` omitido; `model=glm-5` mantido | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-007 | chat sem `sessionId` -> `session_id=chat_IN` | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-008 | mutaçao: sem `flow@` no filtro -> vira StopFailure -> reprova | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-009 | `ai ops office state --state <json>` lista agentes; fidelidade quebrada -> exit 1 | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-010 | Kiro `postToolUse` real sem `tool_name` + `agent_end` -> subagente `done` | feliz | `unit:scripts/check-monitor-fidelity.mjs` |
| CT-011 | mutaçao: sem fechar pendentes -> subagente fica thinking -> reprova | triste | `unit:scripts/check-monitor-fidelity.mjs` |
| CT-012 | `officeHarnessPayload`: agent_name/agent_role/stage/trace/model/detail sanitizados | feliz | `unit:scripts/check-office-bridge.mjs` |

## 4. Limitações

- `n/a caminho:permissao: e CLI local (exit code).`
- `n/a caminho:dado-invalido: ids vazios = mutacao negativa (CT-008).`
- `n/a caminho:duplicidade: flow@ descartado na ponte (CT-001).`
- `n/a caminho:nao-encontrado: artefato ausente = CT-009.`
- `n/a caminho:erro-api: nenhum office real e chamado.`
- `n/a tela: sem UI; prova por funcao pura e /api/state.`
- `n/a resposta:variantes-de-resposta: e config de agente.`
