# Tarefas — MON-009: Fluxo do chat por evidência e monitor de decisão

> Status: a MON-009 v1 já foi implementada (commits 755a7bd e 5c6faea). Os
> defeitos medidos em 23/12/2026 estão na MON-010 (alertas falsos) e a
> delegação do gerente está na MON-011 CA-9. Este plano registra o que a
> v1 cobriu e o que ficou pendente.

Formato: `T-n · escopo · fronteira · cobre · wave`.

- **T-1** · escopo: `src/hooks/SessionDemand.ts` · fronteira: produto · cobre: CA-1 · wave: 1
- **T-2** · escopo: `src/hooks/HarnessHook.ts` · fronteira: produto · cobre: CA-2 · wave: 2
- **T-3** · escopo: `src/hooks/ShellCommandClass.ts` · fronteira: produto · cobre: CA-3 · wave: 2
- **T-4** · escopo: `src/cli/plan-commands.ts` · fronteira: produto · cobre: CA-4 · wave: 3
- **T-5** · escopo: `src/hooks/FlowPolicy.ts` · fronteira: produto · cobre: CA-5, CA-6, CA-7 · wave: 3
- **T-6** · escopo: `src/monitor/MonitorView.ts` · fronteira: produto · cobre: CA-8 · wave: 4
- **T-7** · escopo: `src/core/KiroUsage.ts` · fronteira: produto · cobre: CA-9 · wave: 4
- **T-8** · escopo: `scripts/check-flow-evidence.mjs` · fronteira: produto · cobre: CA-10 · wave: 4
