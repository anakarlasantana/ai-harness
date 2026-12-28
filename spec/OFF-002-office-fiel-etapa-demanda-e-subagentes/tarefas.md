# Tarefas — OFF-002

Formato: `T-n · escopo · fronteira · cobre · wave`.

- [x] **T-1** · escopo: `src/monitor/OfficeMeta.ts` + `OfficeBridge.ts` (`flow@` -> null; alerta -> `Notification policy_alert`) · fronteira: produto · cobre: CA-1 · wave: 1
- [x] **T-2** · escopo: `src/monitor/OfficeBridge.ts` (`hookEventOf` guarda: meta nunca StopFailure) · fronteira: produto · cobre: CA-1 · wave: 1
- [x] **T-3** · escopo: `src/monitor/OfficeBridge.ts` (`session_title` `<projeto> · <demanda>`) · fronteira: produto · cobre: CA-4 · wave: 1
- [x] **T-4** · escopo: `src/monitor/OfficeBridge.ts` (`model=auto` omitido) · fronteira: produto · cobre: CA-5 · wave: 1
- [x] **T-5** · escopo: `src/monitor/OfficeBridge.ts` (chat sem sessao -> `chat_<projeto>`) · fronteira: produto · cobre: CA-6 · wave: 1
- [x] **T-6** · escopo: `src/monitor/OfficeBridge.ts` (`SubagentStart` com `tool_name=Agent` + `description` `<demanda> · <etapa>`) · fronteira: produto · cobre: CA-3, CA-10 · wave: 1
- [x] **T-7** · escopo: `src/hooks/HarnessHook.ts` (fecha subagentes pendentes no `agent_end`/proxima tool do pai) · fronteira: produto · cobre: CA-9 · wave: 2
- [x] **T-8** · escopo: `scripts/check-monitor-fidelity.mjs` (payload Kiro real sem `tool_name`; `agent_end` fecha; mutaçao) · fronteira: teste · cobre: CA-9, CA-10 · wave: 2
- [x] **T-9** · escopo: `scripts/check-office-bridge.mjs` (CA-1..CA-6, mutaçoes) · fronteira: teste · cobre: CA-1..CA-6 · wave: 2
- [x] **T-10** · escopo: `src/cli/office-commands.ts` + `command-registry.ts` + `docs/glossario.md` (`ai ops office state`) · fronteira: produto · cobre: CA-7 · wave: 1
- [x] **T-11** · escopo: `src/monitor/OfficeHarness.ts` (`officeHarnessPayload`) · fronteira: produto · cobre: CA-2, CA-3 · wave: 3
- [x] **T-12** · escopo: `scripts/office-harness-server.mjs` + `OfficeService.ts` + `scripts/office-setup.mjs` (adapter `harness` em bundle) · fronteira: produto · cobre: CA-2, CA-3 · wave: 3
- [x] **T-13** · escopo: `src/monitor/OfficeBridge.ts` (segmento `harness` quando o office anuncia o adapter) · fronteira: produto · cobre: CA-2 · wave: 3
- [x] **T-14** · escopo: `docs/hooks-de-sessao.md`, `docs/verificacao-e-testes.md`, `README.md`, `docs/arquitetura.md` · fronteira: produto · cobre: CA-8 · wave: 3
