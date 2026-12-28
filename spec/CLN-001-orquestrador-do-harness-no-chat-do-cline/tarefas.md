# Tarefas — CLN-001: Orquestrador do harness no chat do Cline

Formato: `T-n · escopo · fronteira · cobre · wave`.

- [x] **T-1** · escopo: `src/context/ClineAgentSync.ts` · fronteira: produto · cobre: CA-1, CA-2, CA-3, CA-6 · wave: 1
- [x] **T-2** · escopo: `src/context/ProviderHookTable.ts` · fronteira: produto · cobre: CA-4 · wave: 1
- [x] **T-3** · escopo: `src/cli/lessons-commands.ts` · fronteira: produto · cobre: CA-5 · wave: 2
- [x] **T-4** · escopo: `scripts/check-cline-agents.mjs` · fronteira: teste · cobre: CA-1, CA-2, CA-3, CA-4, CA-5, CA-6 · wave: 2
- [x] **T-5** · escopo: `package.json` · fronteira: produto · cobre: CA-1, CA-2, CA-3, CA-4, CA-5, CA-6 · wave: 3
- [x] **T-6** · escopo: `docs/glossario.md` · fronteira: produto · cobre: CA-1, CA-2, CA-3, CA-4, CA-5, CA-6 · wave: 3
- [x] **T-7** · escopo: `affiliate-automation/.harness/context.json` · fronteira: produto · cobre: CA-1, CA-2 · wave: 3

## Evidência (24/12/2026)

- `npm run check` → FULLEXIT=0 (inclui `check:cline-agents: tudo ok`).
- `ai ops cline sync-agents --emit` no `affiliate-automation`: 11 agentes
  (anthropic em spec/plan/review/rework/debug/ship; `openai-compatible` em
  code/qa/simplify/sync) + bloco ORQUESTRADOR no `.clinerules`.
- `ai ops cline check-agents` → `✓ agentes do Cline ok (10 etapa(s))`.
- `ai ops umbrella sync --emit` depois: bloco ORQUESTRADOR preservado.
