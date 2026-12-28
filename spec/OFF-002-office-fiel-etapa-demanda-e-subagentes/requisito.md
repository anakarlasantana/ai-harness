---
id: OFF-002
titulo: "Escritório 3D fiel: etapa, demanda, subagentes e modelo reais"
tipo: Improvement
persona: Quem usa o escritório 3D para acompanhar o trabalho do harness
prioridade: ALTA
origem: validacao em 28/12/2026 - sessao Kiro b5e2d2be (547 eventos, 5 etapas, 4 subagentes) aparece
  como 'Claude Code' model=auto + 4 subagentes vazios + 5 erros falsos + 3 sessoes readiness-*
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-28T23:25:50.952Z
aprovado_sha: 85c0c805da5c0899b2e2d6bb3f73eb9aee41dc944ce9580586575697274dbc8f
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação) | CA-9: prova será conferida em ai verify proofs (após a implementação) | CA-10:
  prova será conferida em ai verify proofs (após a implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
---

## História

Como quem observa o escritório 3D, quero ver **quem é** (agente e etapa), **o que está fazendo**
(demanda e etapa), **com qual modelo** e **quais subagentes** estão ativos — sem nome sorteado,
sem erro inventado e sem sessão fantasma —, e quero que **o subagente saia do escritório quando
conclui**, para acompanhar o processo com fidelidade e rapidez.

## Contexto (medido em 28/12/2026)

- `/api/state` do `agent-office-3d` (127.0.0.1:4317): 4 agentes; 3 são `readiness-*` (available,
  `toolCount=0`, `model=None`) criados por `ai verify ready`; 1 é a sessão Kiro `b5e2d2be`
  mostrada como `Guido · Claude Code · model=auto · 478 tools · errors=5`.
- A sessão `b5e2d2be` tem 547 eventos `kiro`: `harness-orchestrator@kiro` (538), 5 etapas
  (`chat` 264 · `code` 226 · `qa` 40 · `audit` 12 · `spec` 5), 4 delegações com 4 modelos
  (`qwen3-coder-next`, `glm-5`×2, `gpt-5.6-luna`), 5 alertas de política e 0 erros reais.
- A ponte `OfficeBridge.toOfficePayload` envia `flow@<traceId>` (transições de etapa,
  `alerta:*`, `validated`) com `session_id = traceId` → cria sessão nova no office; alertas
  viram `StopFailure` (erros falsos).
- O engine do office só guarda `model` do main (`engine.ts:201`); `normalize.ts` só lê
  `tool_detail.description` quando `tool_name ∈ {Agent,Task}`; `sessionTitle` é aceito pelo
  adapter e **descartado** pelo engine.
- Os subagentes (`code-reviewer`, `security-auditor`, `architecture-reviewer`, `test-engineer`)
  têm 11 eventos `thinking` e **0 `done`** (o Kiro tem `ToolResult`, mas o hook `postToolUse`
  não gera `done`); o office os mantém `unknown` por até 3 h (`inactiveRemoveMs`).
- Os especialistas do Kiro no alvo (`IN/.kiro/agents/*.json`) **não têm hooks** (`hooks: {}`);
  só os `harness-*` têm.

## Regras de negócio

- RN-1: evento de meta-agente (`agentId` começando por `flow@`) **nunca cria sessão nem vira
  `StopFailure`/`PostToolUseFailure`** no office. Transição de etapa (`validated`, `approved`)
  é descartada da ponte; alerta de política (`persona` começa com `alerta:`) vira
  `Notification` `notification_type='policy_alert'`, sem `agent_id` e sem contagem de erro.
- RN-2: o **main** exibe o agente real (`agent_role` = persona, ex. `harness-orchestrator`) e a
  **etapa** (`agent_name` = `squad`/`stage.to`, ex. `code`), não o nome sorteado.
- RN-3: o **subagente** exibe `agent_name` = persona, `agent_role` = persona, o **modelo real**
  e `currentTask = "<demanda> · <etapa>"`.
- RN-4: **demanda** (`traceId`) e **etapa** visíveis: `session_title` = `<projeto> · <demanda>`
  (≤ 80) e `tool_detail.description` = `<demanda> · <etapa>`.
- RN-5: `model = 'auto'` não é exibido como se fosse modelo (omitido no payload).
- RN-6: `sessionId` ausente no chat (`traceId = 'chat'`) vira `session_id = 'chat_<projeto>'` —
  nunca uma sessão `'chat'` global.
- RN-7: **subagente concluído sai do office**: quando o pai termina o turno (`agent_end`) ou
  segue para a próxima tool, os subagentes pendentes daquela delegação recebem `done`
  (`SubagentStop`), e o office os remove em ~12 s (em vez de `unknown` por 3 h).
- RN-8: `ai ops office state` imprime o estado atual do office por agente
  (`name · role · etapa · demanda · model · state · tools · errors`) e **reprova (exit 1)**
  quando a fidelidade está quebrada (`role='Claude Code'` num projeto com `.harness`, ou
  `errorCount` maior que os erros reais).
- RN-9: o office continua sendo um **adapter** do vendor; nada de regra de produto no `src/`.

## Critérios de aceite

- **CA-1** — When um evento de meta-agente (`flow@<traceId>`) chega à ponte, the system shall não criar sessão nem emitir `StopFailure`/`PostToolUseFailure` (alerta → `Notification policy_alert`).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-2** — When o main de uma sessão do harness envia evento, the system shall levar `agent_name` = etapa e `agent_role` = persona (ex. `code` / `harness-orchestrator`) ao office.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-3** — When o subagente é delegado, the system shall levar `agent_name` = persona, `agent_role` = persona, `model` real e `currentTask` = `<demanda> · <etapa>`.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-4** — When o evento tem `traceId` de demanda, the system shall enviar `session_title` curto com `<projeto> · <demanda>` (≤ 80 chars).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-5** — When o `model` do evento é `auto`, the system shall omiti-lo do payload; `model` real é mantido.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-6** — If o chat não tem `sessionId` (`traceId='chat'`), then the system shall usar `session_id = chat_<projeto>` (não `'chat'`).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-7** — When `ai ops office state` lê o `/api/state` (ou um arquivo), the system shall imprimir a tabela por agente e reprovar (exit 1) quando a fidelidade está quebrada.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-8** — When os docs do harness/office são lidos, the system shall documentar a tabela de tradução `AgentEvent → payload → campo do office` e os limites do office.
  prova: `unit:scripts/check-docs.mjs`
- **CA-9** — When o pai termina o turno (`agent_end`) ou segue para a próxima tool, the system shall emitir `done` para os subagentes pendentes (e `SubagentStop`), de modo que o subagente saia do office.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-10** — When um subagente está ativo, the system shall mostrar `currentTask` `<demanda> · <etapa>` e o `model` real no office.
  prova: `unit:scripts/check-office-bridge.mjs`

## Não-objetivos

- Trocar o `defaultAgent` do Kiro.
- Escrever protocolo novo no vendor (`agent-office-3d`).
- Aprovar spec (humano/terminal).
- Criar um arquivo de "demanda" separado (a etapa/demanda vive no `session_title`/`currentTask`).

## Histórico

- 2026-12-28: spec criada apos validacao da sessao Kiro b5e2d2be (547 eventos, 5 etapas, 4 subagentes).
- 2026-12-28T23:25:50.952Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha 85c0c805da5c; avisos aceitos: 10
