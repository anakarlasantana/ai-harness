# PHASE-00: Linha de base e preparação

- **Estado inicial:** `READY`. A unidade U5 (relatório de cobertura) depende de H8, e a U7 (coleta de demandas reais) depende de H9. As demais unidades não dependem de decisão.
- **Depende de:** nada.
- **Libera:** PHASE-01A.

## 3.1 Objetivo

Criar a rede de proteção que torna seguras as fases seguintes. São cinco entregas:

1. Provedores, servidores MCP e CLI de agente **falsos e determinísticos**, injetados por código.
2. Checks de **caracterização** (AUD-019; base do AUD-020) dos módulos que as fases 1–5 vão alterar, inclusive dos comportamentos errados apontados na auditoria (marcados `@legacy`).
3. **Cobertura por módulo** medida sobre a suíte atual.
4. **Atribuição de custo por etapa** corrigida, para que a linha de base faça sentido.
5. **Linha de base** sintética registrada (cenários S1–S6) e o estado inicial de testes e dependências documentado.

Ao final, qualquer mudança nas fases seguintes tem um teste que denuncia regressão, e há números de referência para comparar.

## 3.2 Contexto atual

| Módulo | Arquivo | Comportamento atual | Problema |
| :--- | :--- | :--- | :--- |
| Seleção de provedor | `src/providers/ProviderFactory.ts`, `src/cli/command-registry.ts:101-121` (`buildSession`) | `createProvider(env, …)` dentro da sessão; sem ponto de injeção | Não dá para testar `runStage` sem modelo real (AUD-019) |
| Provedores falsos | `scripts/check-agent-event.mjs:78`, `scripts/bench-fanout.mjs` | Objetos ad hoc por script | Duplicados; não cobrem erro, atraso, tool call, troca de modelo |
| Binário do Kiro | `src/providers/KiroProvider.ts:60` (`KIRO_CLI_BIN`) | Variável troca o binário | Porta para forjar resultado (validação D4); tratada na 1A |
| Orchestrator | `src/engine/Orchestrator.ts` | Testado só com registro que aprova tudo | Caminho de bloqueio e `isError` sem teste |
| `RetryPolicy` | `src/providers/RetryPolicy.ts` | Sem teste | — |
| `execSafe` | `src/engine/CommandRunner.ts` | Sem teste | — |
| MCP | `src/mcp/McpClient.ts`, `McpManager.ts`, `McpRegistry.ts` | Sem teste direto | — |
| `ExecutionMemory` | `src/memory/ExecutionMemory.ts` | Sem teste direto | — |
| Provedores HTTP | `src/providers/OpenAIProvider.ts`, `ClaudeProvider.ts` | Sem teste | — |
| Custo por etapa | `src/core/KiroUsage.ts` (`atribuirEtapa:382`, `loadWindows:440`, `demandaDe:266`); `src/audit/AuditFanOut.ts:284` (`appendStageWindow`) | Janela gravada só pelo plano interno (`runStage`); `demandaDe` aceita números que não são demanda | 91,7% dos créditos sem etapa; IDs falsos (validação D11) |
| Cobertura | — | Não medida | `NODE_V8_COVERAGE` funciona com os scripts (validação D9) |

## 3.3 Escopo

**Será implementado:**
- `scripts/lib/fakes.mjs`: `FakeProvider`, `FakeMcpServer`, `FakeKiroCli` e `FakeHttpLlm`.
- O ponto de injeção **por código**: `deps` opcional em `buildSession` e `runStage`.
- Os checks de caracterização T-GAP-01…18 (plano, seção 16.1) com `@legacy`.
- `scripts/coverage-report.mjs` e a catraca por módulo.
- A instrumentação de custo: janela de etapa para o plano do chat e uma lista de exclusão de IDs.
- `scripts/bench-harness.mjs` (S1–S6) e o registro da linha de base.

**Pode ser refatorado:** só o necessário para injetar dependências (assinaturas de `buildSession`/`runStage`), sem mudar o comportamento.

**Não será alterado:**
- a lógica de segurança, de MCP e de autorização (o comportamento errado continua, fixado como `@legacy`);
- o formato do `context.json`, exceto o campo opcional de exclusão de IDs (U6).

**Etapas futuras:** a correção de qualquer `@legacy` acontece na fase que trata o achado.

## 3.4 Arquitetura proposta

```ts
// src/cli/command-registry.ts  (novo tipo, exportado só para teste)
export interface SessionDeps {
  providerFactory?: (env: AppEnv, stage: StageName) => LLMProvider;
  mcpManagerFactory?: (registry: McpRegistry) => McpManager;
  now?: () => Date;
}
function buildSession(env, flags, stage, deps: SessionDeps = {}): Session
async function runStage(args: RunStageArgs & { deps?: SessionDeps }): Promise<void>
export async function runStageForTest(args): Promise<void>  // reexport de runStage
```

- **Regra de segurança da D4:** nenhuma flag da CLI, nenhuma variável de ambiente e nenhum campo do `context.json` escolhe o provedor falso. A injeção só existe para quem importa o módulo (os testes).
- **Check estático novo:** a CLI não contém `scripted`, `fake` ou `FakeProvider` em `src/` fora do tipo `SessionDeps`.

**FakeProvider** (`scripts/lib/fakes.mjs`):

```js
new FakeProvider({ script: [
  { text: 'ok' },
  { toolCalls: [{ name: 'srv.tool', arguments: {...} }] },
  { error: { status: 429, message: 'rate limit' } },
  { delayMs: 50, text: '...' },
  { match: (messages) => …, text: … },   // resposta condicionada
]})
// registra cada chamada: messages, options.model, options.tools.map(name), signal?
```

- **FakeMcpServer:** processo Node stdio real, com o SDK MCP já instalado. Recebe as ferramentas por arquivo JSON e tem comportamentos `ok`, `isError`, `sleepMs`, `malformed`, `huge`, `exit`, `printEnv`. Registra num arquivo as chamadas recebidas, para provar que uma chamada **não** chegou.
- **FakeKiroCli:** script executável que imprime uma saída fixa (texto ou pseudo-JSON de ferramenta), dorme ou sai com código configurável.
- **FakeHttpLlm:** `http.createServer` local com formato `chat/completions` e `messages` (Claude); erros 400/401/429/5xx e atraso.

## 3.5 Plano de implementação

| U | Objetivo | Arquivos | Mudanças | Depende | Riscos | Testes |
|---|---|---|---|---|---|---|
| U1 | Fakes compartilhados | `scripts/lib/fakes.mjs` (novo) | Os 4 fakes acima | — | Fake divergir do provedor real | `check-fakes.mjs`: cada fake responde como especificado; o `FakeMcpServer` lista e chama pelo SDK real |
| U2 | Injeção por código | `src/cli/command-registry.ts` (`buildSession`, `runStage`, `Session`) | Parâmetro `deps` opcional; sem mudança de comportamento | U1 | Quebrar a chamada atual | `check-session-deps.mjs`: `runStageForTest` com o `FakeProvider` grava trace, custo e status; **check estático**: nenhuma flag, variável ou campo de contrato escolhe o fake; todos os checks atuais verdes |
| U3 | Caracterização do núcleo | `scripts/check-orchestrator-core.mjs`, `check-retry-policy.mjs`, `check-exec-safe.mjs`, `check-mcp-runtime.mjs`, `check-execution-memory.mjs`, `check-qa-loop.mjs` (novos) | T-GAP-01, 02, 03, 07, 08, 09, 10, 11 | U1 | Teste frágil a tempo (usar relógio injetado) | Ver 3.6 |
| U4 | Caracterização dos provedores e do contexto | `check-openai-provider.mjs`, `check-claude-provider.mjs`, `check-kiro-provider.mjs`, `check-context-assembler.mjs`, `check-endpoint-resolver.mjs` (novos) | T-GAP-04, 05, 06, 12, 18 | U1 | O `KiroProvider` usa `spawnSync` (bloqueia); medir, não corrigir | Ver 3.6 |
| U5 | Cobertura | `scripts/coverage-report.mjs` (novo), `package.json` (`coverage`), `docs/implementation-evidence/PHASE-00/coverage-baseline.json` | `npm run check` com `NODE_V8_COVERAGE`; soma por arquivo de `dist/`; mapeamento para `.ts` pelo `.js.map` (com `c8 report` se H8 = c8; senão, script próprio sem mapeamento) | H8 (só o formato do relatório) | Custo de tempo do `check` | `check-coverage-ratchet.mjs`: o mutante que remove um check reduz a cobertura do módulo e reprova |
| U6 | Atribuição de custo | `src/core/KiroUsage.ts` (`demandaDe`), `src/hooks/HarnessHook.ts` (janela por delegação), `src/audit/AuditFanOut.ts` (`appendStageWindow` reutilizado), `LocalContextLoader` (campo opcional `cost.excludeIds: string[]`) | Hook do plano do chat grava janela de etapa no início e no fim da delegação a um `harness-<etapa>`; `demandaDe` ignora IDs da lista do alvo e números que são o uid ou o nome do usuário no caminho | — | Turnos antigos continuam sem etapa (não há reprocessamento retroativo) | `check-kiro-usage` ampliado: delegação gera janela; ID excluído vira `sem-id`; mutante sem a janela volta a `nao-atribuido` |
| U7 | Linha de base | `scripts/bench-harness.mjs` (novo), `docs/implementation-evidence/PHASE-00/baseline.md` | Cenários S1–S6 com `FakeProvider` e latência fixa; 5 execuções, mediana e p90; registro de `npm audit`, `npm ls`, contagem de checks e duração do `check` | U1, U2; H9 só para a seção de demandas reais | Variância da máquina | Executar 2 vezes e registrar a dispersão |
| U8 | Lacunas restantes | `check-hook-adapter-timeout.mjs` (T-GAP-17), `check-approval-legacy.mjs` (T-GAP-14, 15, 16) | Caracterizar a falha aberta do adaptador e a forja de aprovação **no comportamento atual** (`@legacy`) | U1 | Teste de forja não pode rodar no workspace real | Tudo em `mktemp -d` |

## 3.6 Estratégia de testes

| Check | Positivos | Negativos / extremos | `@legacy` (comportamento errado fixado) |
| :--- | :--- | :--- | :--- |
| `check-orchestrator-core` | Texto → `done`; tool call → resultado no histórico; reserva de modelo após "model not found" sem consumir iteração | Teto de iterações; erro 401 não troca de modelo; lista de reservas esgotada | `isError: true` do MCP conta como sucesso; ferramenta fora de `mcpTools` executa se o nome for passado |
| `check-retry-policy` | Classes `transient`, `rate_limit`, `server` repetem com o atraso da tabela (relógio injetado) | `auth`, `billing`, `model_not_found`, `fatal` não repetem; `maxTries=1` | — |
| `check-exec-safe` | Comando da whitelist roda; `timeoutMs` mata com SIGKILL; `clipped` corta 50/100 | Raiz fora da whitelist lança; `;` não encadeia (sem shell) | Ambiente completo herdado (`FAKE_SECRET` aparece no filho); `node -e` aceito; `docker` aceito |
| `check-mcp-runtime` | `FakeMcpServer` sobe, lista, chama; `killAll` encerra o pid (conferido por `kill -0`) | Servidor que sai na partida não derruba o `start`; tarefa sem servidores | Chamada sem timeout (o teste aplica teto próprio e registra o travamento); `printEnv` mostra `FAKE_SECRET`; nome desconhecido cai no 1º servidor; servidor sem `autoApprove` aprova `update_x` |
| `check-execution-memory` | 50 `appendTrace` concorrentes, 50 entradas | Processo filho morto no meio da gravação → arquivo legível (anterior ou novo, nunca truncado) | — |
| `check-qa-loop` | Passa na 1ª; falha → correção (fake) → passa | 3 falhas → `passed:false`; feedback registrado | — |
| `check-openai-provider` | `tool_calls` e texto via `FakeHttpLlm`; `/v1` anexado | 400 por `role:tool` órfão; timeout de 120 s (simulado com relógio ou teto reduzido por parâmetro de construtor) | — |
| `check-claude-provider` | `tool_use` e texto | 401 não repete | Sem `AbortSignal` |
| `check-kiro-provider` | `FakeKiroCli`: pseudo-JSON vira tool call; `cleanKiroOutput` remove o rodapé | Saída vazia e código ≠ 0 lança | `spawnSync` bloqueia o event loop: medir com um temporizador paralelo que não dispara durante a chamada |
| `check-context-assembler` | `core.md` sempre; skills da etapa; regras do alvo | Etapa sem `agentPath` (`sync`) | Conteúdo do repositório sem envelope de dado não confiável |
| `check-endpoint-resolver` | Precedência `HARNESS_*` > `OPENAI_*` > `ANTHROPIC_*` > `KIRO_*`; qualificação do nome do modelo por fornecedor | Base URL com `/v1/chat/completions` colado | — |
| `check-hook-adapter-timeout` | — | — | `ai` que dorme mais de 15 s → adaptador sai com 0 |
| `check-approval-legacy` | — | — | Frontmatter forjado libera G1; `specApproved` concede `remote-write`; `script(1)` aprova (se `script` existir; senão `SKIP` com motivo) |

**Regra do `@legacy`:** cada asserção legada é escrita como `legacy('AUD-0xx', cond, 'descrição')`, e o helper imprime `legacy` em vez de `ok`. A fase que corrige o achado **inverte** a asserção, e a inversão é a evidência da correção.

**Regressão:** os 87 checks atuais, sem mudança.

## 3.7 Critérios de aceite

1. Os fakes rodam sem rede e sem credencial: o `check-fakes` passa com `HOME` e `PATH` mínimos.
2. `runStageForTest` com o `FakeProvider` executa `review` e `code` (com `--sem-spec`) e grava `executionTrace`, `cost` e `status` na tarefa.
3. O check estático prova que nenhuma flag, variável ou campo de contrato ativa o `FakeProvider`.
4. Os 13 checks novos da seção 3.6 passam. Cada um tem ao menos um mutante que o reprova, registrado em `mutants.txt`.
5. Todo comportamento `@legacy` listado na tabela 3.6 está fixado por uma asserção `legacy(…)`.
6. A cobertura de referência (`coverage-baseline.json`) existe, com valores por arquivo de `dist/` para os módulos de 3.2, e a catraca reprova uma queda.
7. Numa sessão de teste (fixture, sem o Kiro real), a delegação a um `harness-<etapa>` grava a janela, e o turno simulado é atribuído à etapa. O ID excluído vira `sem-id`.
8. `baseline.md` contém, para S1–S6: mediana e p90 de tempo total, número de chamadas ao modelo, número de agentes e duração do `npm run check`. Também contém o estado de `npm audit --omit=dev` (contagem por severidade) e `npm ls` das dependências diretas.
9. `npm run check`, `typecheck` e `build` com EXIT 0; o `AGENTS.md` lista os checks novos.

## 3.8 Evidências

`docs/implementation-evidence/PHASE-00/` com:
- saída de cada check novo;
- `mutants.txt`;
- `coverage-baseline.json`;
- `baseline.md`, com a saída bruta do benchmark em `bench-raw/`;
- `npm-audit.json` (só contagens e IDs de advisory);
- `checks-list.txt` (lista e duração);
- `gate.md`.

## 3.9 Rollback

- Cada unidade é um commit, revertido com `git revert`.
- A U2 é a única mudança de produção; sua reversão volta à assinatura antiga, e os checks novos que dependem dela ficam desligados no `check:all` no mesmo commit de reversão.
- A U6 é aditiva: sem a lista de exclusão, o comportamento é o anterior.

## 3.10 Gate de conclusão

- [ ] Critérios 1–9 de 3.7 conferidos, cada um com evidência.
- [ ] Nenhum check existente alterado (diff de `scripts/check-*.mjs` atuais = vazio, exceto o `check-kiro-usage` ampliado na U6).
- [ ] H8 respondida, ou a U5 entregue com o script próprio e a decisão registrada como provisória.
- [ ] H9 respondida, ou registrada como pendente para a FINAL (não bloqueia este gate).
- [ ] Aprovação humana registrada no `IMPLEMENTATION_PROGRESS.md`.
