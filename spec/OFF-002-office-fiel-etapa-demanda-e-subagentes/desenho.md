# Desenho — OFF-002

## Onde vive

| Camada | Arquivo | Papel |
| :--- | :--- | :--- |
| meta | `src/monitor/OfficeMeta.ts` | `isMetaAgent` (sai de `MonitorView` para não criar ciclo) |
| ponte | `src/monitor/OfficeBridge.ts` | `flow@` fora, alerta→`policy_alert`, `session_title` com demanda, `model=auto` fora, `chat_<projeto>`, `tool_name=Agent` no subagente |
| payload harness | `src/monitor/OfficeHarness.ts` | `officeHarnessPayload(event)` (agent_name/agent_role/stage/trace/model/detail) |
| hook | `src/hooks/HarnessHook.ts` | fecha subagentes pendentes no `agent_end` (e próximo `tool_call`) do pai |
| serviço | `src/monitor/OfficeService.ts`, `scripts/office-harness-server.mjs` | sobe o servidor com o adapter `harness` extra (bundle esbuild do `startServer` do vendor) |
| CLI | `src/cli/office-commands.ts`, `src/cli/command-registry.ts`, `docs/glossario.md` | `ai ops office state [--json] [--state <json>] [--project <p>] [--watch]` |
| setup | `scripts/office-setup.mjs` | valida `providers` contém `harness` |
| testes | `scripts/check-office-bridge.mjs`, `scripts/check-monitor-fidelity.mjs` | mutações CA-1..CA-7, CA-9, CA-10 |

## Tradução `AgentEvent → payload → campo do office`

| AgentEvent | payload (claude-code / harness) | campo no office | aparece como |
| :--- | :--- | :--- | :--- |
| main, `squad=code` | `agent_name=code`, `agent_role=harness-orchestrator`, `stage=code` | `name`, `role` | `code` · `harness-orchestrator` |
| delegação (`parentId`+`handoff`) | `SubagentStart` + `tool_name=Agent`, `agent_id`, `agent_type=persona`, `model`, `tool_detail.description="73736 · code"` | `kind=subagent`, `role`, `model`, `currentTask` | `code-reviewer` · `qwen3-coder-next` · `73736 · code` |
| `phase=done` (pai) | fecha pendentes → `SubagentStop` | subagente `done` → sai (~12 s) | — |
| `flow@<traceId>` | **`null`** | — | (não cria avatar) |
| `flow@` + `alerta:*` | `Notification notification_type=policy_alert` | activity warning | alerta (sem erro) |
| `traceId` demanda | `session_title="IN · 73736"` | `sessionTitle` (engine atual ignora; ver limites) | — |
| `model=auto` | omitido | — | — |
| chat sem sessão | `session_id=chat_IN` | sessão do projeto | — |

## Limites do office (documentados, não corrigidos aqui)

- 7 estados (`available/working/waiting/done/error/disconnected/unknown`); sem "etapa".
- `sessionTitle` é aceito pelo adapter e **descartado** pelo engine (`engine.ts` não o guarda).
- `model` só é guardado para o main (`engine.ts:201`); no adapter `claude-code` o `model` de
  subagente não aparece (por isso `currentTask` leva o rótulo `<demanda> · <etapa>`).
- `DESK_COUNT=10` (acima disso vai para o lounge); sessão sem eventos é removida em 3 h.
- `tool_detail.description` só é lido com `tool_name ∈ {Agent, Task}`.

## Fronteira

- `flow@` nunca é sessão nem erro; alerta é aviso (`policy_alert`).
- O payload do adapter `harness` é **sanitizado** (ids `^[A-Za-z0-9_-]{1,128}$`, strings ≤ 120).
- O harness não edita o vendor: o adapter extra sobe por bundle (`startServer({ adapters })`).
