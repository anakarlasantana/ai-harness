# Tarefas — MON-010: Correção dos alertas falsos da política de fluxo

Formato: `T-n · escopo · fronteira · cobre · wave`. Cada tarefa cobre um critério; a prova é o check declarado no requisito.

- **T-1** · escopo: `src/hooks/SessionDemand.ts` · fronteira: produto · cobre: CA-1, CA-2 · wave: 1
- **T-2** · escopo: `src/hooks/HarnessHook.ts` · fronteira: produto · cobre: CA-3, CA-4 · wave: 2
- **T-3** · escopo: `src/hooks/FlowPolicy.ts` · fronteira: produto · cobre: CA-5, CA-6 · wave: 3
- **T-4** · escopo: `src/hooks/ShellCommandClass.ts` · fronteira: produto · cobre: CA-6 · wave: 3
- **T-5** · escopo: `src/cli/dashboard-server.ts` · fronteira: produto · cobre: CA-7 · wave: 4
- **T-6** · escopo: `scripts/check-flow-evidence.mjs` · fronteira: produto · cobre: CA-1, CA-2, CA-3, CA-4, CA-5, CA-6, CA-7 · wave: 4
- **T-7** · escopo: `scripts/check-flow-policy.mjs` · fronteira: produto · cobre: CA-3, CA-4, CA-5 · wave: 4
- **T-8** · escopo: `scripts/check-monitor-ui.mjs` · fronteira: produto · cobre: CA-7 · wave: 4
