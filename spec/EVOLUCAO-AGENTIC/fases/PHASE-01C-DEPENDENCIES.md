# PHASE-01C: Dependências

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-01A `PASSED`. Não roda ao mesmo tempo que a 1B (ordem padrão: depois da 1B).
- **Pergunta bloqueante:** H5 (passo 2).
- **Libera:** PHASE-02 (junto com a 1B).

**Divergência registrada.** O pedido desta etapa coloca `cross-spawn`, `hono` e o SDK MCP no passo 1 da 1C. A validação (D6, seção 12) os colocou na 1A, porque corrigem a vulnerabilidade crítica sem troca de versão maior. Esta spec segue a validação: o passo 1 é **entregue** na PHASE-01A (U10). Aqui ele é **reconferido** e completado com o que tiver aparecido no meio tempo. Se o responsável preferir a ordem do pedido, basta mover a U10 da 1A para o passo 1 abaixo, sem outra mudança.

## 3.1 Objetivo

Eliminar as vulnerabilidades ALTAS restantes (`zod` <4.6.6 e `openai` via `zod`) sem quebrar contratos, provedores nem checks. Ao final, `npm audit --omit=dev` não tem crítico nem alto, ou o que restar tem exceção registrada com prazo.

## 3.2 Contexto atual

| Item | Fato | Fonte |
| :--- | :--- | :--- |
| Versões | `zod` 3.25.76, `openai` 4.104.0, `@modelcontextprotocol/sdk` 1.32.2 (aceita `zod ^3.25 \|\| ^4.0`), `zod-to-json-schema` 3.25.2 (dependência do SDK) | `npm ls` |
| Registro | `openai@latest` 7.82.1 (peer `zod ^3.25 \|\| ^4.0`); `zod` 4.6.7 corrige o advisory | `npm view`, `npm audit --json` |
| Uso do `openai` | Só `src/providers/OpenAIProvider.ts` (`new OpenAI`, `chat.completions.create`), com fallback para `fetch` nativo (`OpenAIProvider.ts:124,154-163`) | código |
| Uso do `zod` | 12 arquivos, cerca de 151 construções; `z.record` com 1 argumento em `src/hooks/CommandGuard.ts:58,60` e `src/context/LocalContextLoader.ts:34`; `.strict()`, `.default()`, `.superRefine`, `error.issues` | busca |
| Risco do advisory do `zod` | Exaustão de memória com coleção grande e restrita; entradas atuais = contrato local e respostas do modelo | validação D6 |

## 3.3 Escopo

**Será implementado:**
- passo 1: reconferência;
- passo 2: `openai`, conforme H5;
- passo 3: `zod` 4;
- passo 4: `templates.lock` (AUD-018, cadeia de suprimentos de prompts e skills).

**Pode ser refatorado:** os schemas zod, só o necessário para a API nova; o `OpenAIProvider`.

**Não será alterado:** o comportamento dos contratos (os mesmos campos válidos e inválidos); as mensagens de erro do contrato que os checks conferem, exceto para equivalentes registrados.

**Etapas futuras:** nenhuma.

## 3.4 Arquitetura proposta

Sem mudança de arquitetura. Três passos, cada um num commit isolado com a sua própria reversão.

## 3.5 Plano de implementação

| Passo | Objetivo | Arquivos | Mudanças | Depende | Riscos | Testes |
|---|---|---|---|---|---|---|
| 1 | Reconferir as dependências sem versão maior | `package-lock.json` | Atualizações de patch e minor dentro das faixas atuais | — | Nenhum | `npm audit --omit=dev` (contagens); suíte completa |
| 2A (H5 = remover o SDK) | `OpenAIProvider` só com `fetch` | `src/providers/OpenAIProvider.ts`, `package.json` | Remover `import OpenAI`; usar o caminho `fetch` já existente como único; manter `withRetry`, `AbortSignal.timeout` e o formato `tool_calls` | PHASE-00 `check-openai-provider` | Recurso do SDK usado sem perceber (streaming não é usado **[HIPÓTESE a confirmar por busca]**) | `check-openai-provider` (todos os casos), mais Groq/DeepSeek simulados no `FakeHttpLlm` (role `tool` órfão, `/v1`) |
| 2B (H5 = atualizar) | `openai` 4 → versão maior atual | idem | Ajustar a construção do cliente e os tipos; manter o fallback | idem | Três versões maiores de diferença | idem + teste de tipos (`typecheck`) |
| 3a | Preparar os schemas para o zod 4 | 12 arquivos com zod | `z.record(X)` → `z.record(z.string(), X)`; revisar `.default()` em objetos aninhados (`GuardConfigSchema`, `FlowConfigSchema`, `AuditContract`); funciona no zod 3 também | — | Diferença sutil de `.default` | `check-contract`, `check-guard`, `check-security-policy`, `check-prompt-authorization`, `check-audit-*` |
| 3b | Trocar o pacote para o zod 4 | `package.json`, `package-lock.json` | `zod@^4.6.7`; ajustar as mensagens (`message` → `error`) onde o código monta mensagem | 3a | O SDK MCP e o `zod-to-json-schema` com zod 4 | Suíte completa; `check-mcp-runtime` (o SDK converte `inputSchema`) |
| 4 | Procedência de templates e skills (AUD-018) | `templates/kiro-v5/**`, `vendor/` (lista declarada), `templates.lock` (novo), `scripts/check-templates-lock.mjs` (novo) | `templates.lock` com o sha256 por arquivo e a origem (commit ou versão do pacote); o check reprova divergência ou arquivo fora do lock | — | Atualização legítima de template exige atualizar o lock no mesmo commit | Mutante: alterar um prompt sem o lock reprova; adicionar arquivo fora do lock reprova |
| 3c | Contrato real do alvo | — | Validar o `.harness/context.json` do IN (somente leitura) e o `.harness/context.json.example` com o schema novo | 3b | Contrato do IN usar construção aceita só no zod 3 | Script de leitura: `LocalContextLoader.load(<IN>)` sem erro; comparar o objeto resolvido antes e depois (igualdade profunda, sem os campos com `default` novo documentados) |

## 3.6 Estratégia de testes

- **Positivos:** os contratos válidos atuais resolvem para o **mesmo** objeto (snapshot de `LocalContextLoader.load` da fixture e do IN, gravado antes do passo 3a).
- **Negativos:** campo desconhecido reprova; regex inválida reprova; tipo errado reprova. Os textos de erro conferidos pelos checks continuam nomeando o campo.
- **Extremos:**
  - coleção grande no contrato (10 mil regras de guard) não trava: tempo limite no teste;
  - o advisory do zod com o tamanho do caso público (só se o PoC for reproduzível sem rede).
- **Provedores:** `check-openai-provider`, `check-claude-provider` e `check-kiro-provider` verdes; `ai ops doctor --json` sem o modo `--probe` (que usaria rede).
- **Regressão:** suíte completa, `check:mutation`, `check:security-bypass`.

## 3.7 Critérios de aceite

1. `npm audit --omit=dev` retorna 0 crítico e 0 alto. O que restar de baixo fica listado.
2. O snapshot de `LocalContextLoader.load` (fixture e IN) é igual antes e depois. Diferenças, só nos campos documentados, cada uma com justificativa.
3. `check-openai-provider` passa com o cenário OpenAI e com o cenário "DeepSeek" (role `tool` com âncora) simulados.
4. Se H5 = remover: `openai` sai do `package.json`, e nenhum `import 'openai'` resta (busca estática).
6. `check-templates-lock` passa, e o mutante que altera um prompt de agente reprova (AUD-018).
5. `npm run check`, `typecheck` e `build` com EXIT 0.

## 3.8 Evidências

- `npm-audit-before.json` e `npm-audit-after.json` (só contagens e IDs).
- `npm ls` antes e depois.
- Snapshots do contrato e o diff.
- Saída dos checks de provedor.
- `gate.md`.

## 3.9 Rollback

Por passo: restaurar `package.json` e `package-lock.json` do commit anterior, rodar `npm ci` e depois `git revert` do commit do passo. O passo 3a é compatível com o zod 3 e **não** precisa ser revertido se o 3b falhar.

## 3.10 Gate de conclusão

- [ ] H5 respondida.
- [ ] Critérios 1–5 com evidência.
- [ ] Suíte completa, `check:mutation` e `check:security-bypass` com EXIT 0.
- [ ] Aprovação humana registrada.
