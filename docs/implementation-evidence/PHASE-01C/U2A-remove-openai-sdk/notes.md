# PHASE-01C passo 2A — notas

## Verificado
- `check-openai-provider` passa (texto, tool_calls, endpoint /chat/completions, 400)
  — pelo caminho `fetch` único; **o suporte ao wire format `openai` continua**
  (OpenAI/Groq/DeepSeek/codex-compatíveis via baseURL do alvo).
- Nenhum `import 'openai'` resta em `src/` (busca estática).
- `openai` fora do `package.json`; `npm audit --omit=dev`: high 2→1 (resta `zod`<4.6.6).
- FECHADO depois: cenário DeepSeek `role:tool` com âncora (assistant.tool_calls) adicionado
  ao `check-openai-provider` (3 `ok` novos + mutante que reprova).

## NÃO VERIFICADO
- (nada pendente deste passo)
