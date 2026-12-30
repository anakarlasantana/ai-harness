# PHASE-03 U6 — signal e usage nos provedores

## Entregue
- `src/providers/LLMProvider.ts`: `CompletionOptions.signal?: AbortSignal` e
  `ProviderResponse.usage?: TokenUsage` (campos OPCIONAIS — compatível).
- `OpenAIProvider`: passa o `signal` ao fetch (`AbortSignal.any([signal, timeout])`)
  e lê `usage` (prompt_tokens/completion_tokens/total_tokens).
- `ClaudeProvider`: passa o `signal` ao fetch e lê `usage` (input_tokens/output_tokens).
- `KiroProvider`: passa o `signal` ao fetch HTTP e lê `usage` (se presente).
- `scripts/check-provider-signal-usage.mjs` (3 ok): usage lido em OpenAI e Claude;
  o signal da tarefa cancela o fetch (AbortError).

## Regressão
`check-openai-provider`, `check-claude-provider` e `check-kiro-provider` seguem verdes.
