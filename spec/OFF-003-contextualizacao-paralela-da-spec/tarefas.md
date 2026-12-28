# Tarefas — OFF-003

Formato: `T-n · escopo · fronteira · cobre · wave`.

- [ ] **T-1** · escopo: `src/cli/spec-commands.ts` (`spec new --card` anexa briefing+lições+baseline) · fronteira: produto · cobre: CA-1 · wave: 1
- [ ] **T-2** · escopo: `src/cli/command-registry.ts` (`spec draft` fan-out com contexto comum; grava `## Abordagem` + CA candidatos) · fronteira: produto · cobre: CA-2, CA-3 · wave: 1
- [ ] **T-3** · escopo: `src/cli/command-registry.ts` (`plan draft` usa a `## Abordagem` + `estimation-analyst`) · fronteira: produto · cobre: CA-4 · wave: 1
- [ ] **T-4** · escopo: `src/context/KiroAgentSync.ts`, `ClineAgentSync.ts` (regra "pedido novo" no prompt) · fronteira: produto · cobre: CA-5 · wave: 2
- [ ] **T-5** · escopo: `scripts/check-spec-draft.mjs` (novo), `scripts/check-plan-draft.mjs` · fronteira: teste · cobre: CA-1..CA-5 · wave: 2
- [ ] **T-6** · escopo: `docs/hooks-de-sessao.md`, `docs/arquitetura.md`, `docs/glossario.md` · fronteira: produto · cobre: CA-6 · wave: 3
- [ ] **T-7** · escopo: `package.json` (`check:spec-draft` e `check:plan-draft` no `check:all`) · fronteira: produto · cobre: CA-6 · wave: 3
