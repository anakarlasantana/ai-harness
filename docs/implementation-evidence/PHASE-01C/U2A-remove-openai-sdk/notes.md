# PHASE-01C passo 2A — notas

## Verificado
- `check-openai-provider` passa (texto, tool_calls, endpoint /chat/completions, 400)
  — pelo caminho `fetch` único; **o suporte ao wire format `openai` continua**
  (OpenAI/Groq/DeepSeek/codex-compatíveis via baseURL do alvo).
- Nenhum `import 'openai'` resta em `src/` (busca estática).
- `openai` fora do `package.json`; `npm audit --omit=dev`: high 2→1 (resta `zod`<4.6.6).

## NÃO VERIFICADO
- Step 3 (zod 4) e step 4 (templates.lock) da 1C ainda pendentes (o high restante é o zod).
- O cenário "DeepSeek role:tool órfão" no check-openai-provider (spec 3.7.3) não foi
  adicionado; o check atual cobre texto/tool_calls/400.
