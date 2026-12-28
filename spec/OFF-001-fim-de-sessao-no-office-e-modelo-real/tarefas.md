# Tarefas — OFF-001

Formato: `T-n · escopo · fronteira · cobre · wave`.

- [x] **T-1** · escopo: `src/hooks/HarnessHook.ts` (`session_end` no EventoNormalizado + fase) · fronteira: produto · cobre: CA-1 · wave: 1
- [x] **T-2** · escopo: `src/core/AgentEvent.ts` (`session_end` no AgentPhase) · fronteira: produto · cobre: CA-1, CA-2 · wave: 1
- [x] **T-3** · escopo: `src/monitor/OfficeBridge.ts` (`session_end→SessionEnd`, `model`, `session_title`, watchdog, leitura do globalState do Cline) · fronteira: produto · cobre: CA-1, CA-2, CA-3, CA-4, CA-5 · wave: 1
- [x] **T-4** · escopo: `src/context/ProviderHookTable.ts` (SessionShutdown/SessionEnd → session_end) · fronteira: produto · cobre: CA-1 · wave: 1
- [x] **T-5** · escopo: `scripts/check-office-bridge.mjs` · fronteira: teste · cobre: CA-1..CA-5 · wave: 2
- [x] **T-6** · escopo: `scripts/check-hooks.mjs` (HARNESS_OFFICE_DISABLED) · fronteira: teste · cobre: CA-6 · wave: 2
- [x] **T-7** · escopo: `docs/` (glossario/hooks) · fronteira: produto · cobre: CA-1..CA-6 · wave: 3
