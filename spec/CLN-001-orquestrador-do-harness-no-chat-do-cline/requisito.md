---
id: CLN-001
titulo: Orquestrador do harness no chat do Cline (dois provedores)
tipo: Improvement
persona: Mantenedor do ai-harness / quem usa o chat do Cline no workspace alvo
prioridade: ALTA
origem: pedido de 24/12/2026 - o chat do Cline abre num modelo critico; o Kiro abre no
  harness-orchestrator (chat.defaultAgent)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-28T23:25:51.567Z
aprovado_sha: 614dfc51c588debd09772875762a04a3ed3e85ba919f316c2bbb40732a7b2242
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-1:
  critério longo (248 chars) — difícil de runVerification | CA-2: prova será conferida em ai verify
  proofs (após a implementação) | CA-3: prova será conferida em ai verify proofs (após a
  implementação) | CA-4: prova será conferida em ai verify proofs (após a implementação) | CA-4:
  critério longo (227 chars) — difícil de runVerification | CA-5: prova será conferida em ai verify
  proofs (após a implementação) | CA-6: prova será conferida em ai verify proofs (após a
  implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
---

## História

Como mantenedor do harness, quero que **o chat do Cline** abra com o **system prompt do
orquestrador do harness** (e os agentes de etapa como tools), para que o chat delegue cada
etapa ao agente/modelo certo — igual ao `harness-orchestrator` do Kiro, mas usando **dois
provedores** (ex.: Anthropic nas etapas de julgamento e DeepSeek nas de execução).

## Contexto (medido em 24/12/2026)

- O Cline CLI 3.0.77 não tem `chat.defaultAgent` (como `.kiro/settings/cli.json`); o chat
  abre no modelo do modo (plan/act) e **não** delega sozinho.
- O Cline CLI tem: `.clinerules/*.md` injetado no **system prompt** (registerRule/user
  instructions, custo 0 de modelo); `.cline/agents/*.yaml` (agente configurado = tool
  `Use the "<name>" subagent`), com `providerId`/`modelId` próprios (o subagente usa
  `je.providerId ?? pai.providerId` / `je.modelId ?? pai.modelId`); `--system <prompt>`
  (override do system prompt); teams (`lead`+`teammates`, `modelId` por teammate).
- Hoje `ProviderHookTable.cline.delegationTools = []` e não existe `ClineAgentSync`:
  o harness gera `.kiro/agents/` (KiroAgentSync) mas nada para o Cline.
- Risco medido: se o chat abrir com um modelo caro e **só** delegar depois de uma chamada,
  o custo dobra ("bola de neve"). A mitigação é o system prompt (regra injetada, custo 0)
  já conter a tabela etapa→agente→modelo e **mandar delegar antes de responder**.

## Regras de negócio

- RN-1: `ai ops cline sync-agents --emit` gera, a partir de `.harness/context.json`
  (`agents.byStage` + `providerByStage`), em `<workspace>/.cline/agents/`:
  `harness-<etapa>.yaml` (name, description, providerId, modelId, tools, prompt) e
  `harness-orchestrator.yaml` (o orquestrador, provider/model próprios).
- RN-2: o mesmo sync regenera o bloco ORQUESTRADOR em `.clinerules/harness-roteamento.md`
  (marcadores `<!-- harness:orchestrator:start/end -->`), com a tabela
  `etapa | agente(tool) | modelo | provedor | effort` e a instrução:
  "Ao receber qualquer pedido, **antes de responder**, delegue à tool `harness-<etapa>`;
  nunca responda direto com o modelo do chat." (o texto é o `orchestratorPrompt()` do
  Kiro, reescrito para a tool do Cline; derivado de `agents.byStage`).
- RN-3: `providerByStage.<etapa>` (schema já existente) vira o `providerId` do YAML —
  reusa o campo em vez de inventar outro; sem ele, herda o provedor do chat
  (modo 1-provedor do Kiro/Claude preservado: nenhum YAML é gerado sem `cline` em
  `umbrella.providers`).
- RN-4: `ProviderHookTable.cline.delegationTools = ['spawn_agent']` — o hook do Cline passa
  a registrar o subagente delegado (`<agente>@cline`, parentId) como o Kiro já faz.
- RN-5: `ai ops cline check-agents` reprova (exit 1) quando: etapa de `agents.byStage` sem
  `harness-<etapa>.yaml`; YAML com `modelId` vazio; `providerId` fora dos provedores
  declarados; ou o bloco ORQUESTRADOR ausente/divergente da tabela do contrato.
- RN-6: O chat do Cline com o system prompt do orquestrador **não pode ignorar** a regra na
  validação: o check materializa um `cline` simulado (ou um workspace `mkdtemp`) e prova
  que (a) a regra do orquestrador está na lista de regras injetadas (`user instructions`) e
  (b) o `--system` gerado a partir do `.harness` contém a tabela + a instrução de delegar.
  Se o modelo ignorar em runtime, o teste registra como `nao_verificado` (não é PASS) — o
  mesmo critério de artefato do harness.

## Critérios de aceite

- **CA-1** — When `ai ops cline sync-agents --emit` roda num alvo com `cline` em `umbrella.providers`, the system shall gerar `.cline/agents/harness-<etapa>.yaml` para cada etapa de `agents.byStage` com `providerId` (de `providerByStage`) e `modelId` (`model`).
  prova: `unit:scripts/check-cline-agents.mjs`
- **CA-2** — When o sync gera, the system shall gravar o bloco ORQUESTRADOR em `.clinerules/harness-roteamento.md` com a tabela etapa→agente→modelo→provedor e a instrução "delegue antes de responder".
  prova: `unit:scripts/check-cline-agents.mjs`
- **CA-3** — Where o alvo não declara `providerByStage`, the system shall gerar os YAMLs sem `providerId` (herda o provedor do chat) e não falhar.
  prova: `unit:scripts/check-cline-agents.mjs`
- **CA-4** — If um agente configurado tem `providerId`/`modelId` no YAML, then o Cline shall usá-los no subagente (sobrescreve o do chat) — provado pela convenção do `delegationTools=['spawn_agent']` e pelo `check` que confere o mapeamento.
  prova: `unit:scripts/check-cline-agents.mjs`
- **CA-5** — If falta o bloco ORQUESTRADOR ou o YAML de uma etapa, then `ai ops cline check-agents` shall reprovar (exit 1).
  prova: `unit:scripts/check-cline-agents.mjs`
- **CA-6** — When `--system` é pedido (`ai ops cline orchestrator-prompt`), the system shall imprimir o prompt do orquestrador (o mesmo do bloco, para `cline -s "$(...)"`), sem chamar modelo.
  prova: `unit:scripts/check-cline-agents.mjs`

## Não-objetivos

- Mexer no `defaultAgent` do Kiro (AUD-002 continua).
- Criar "agente padrão do chat" no Cline (não existe contrato).
- Trocar/duplicar o `.harness/context.json` (a fonte é a mesma).

## Histórico

- 2026-12-24: spec criada apos pedido de orquestracao do chat do Cline com 2 provedores.
- 2026-12-24: implementada (ClineAgentSync, `ai ops cline sync-agents|check-agents|orchestrator-prompt`,
  `ProviderHookTable.cline.delegationTools=['spawn_agent']`, `check-cline-agents`);
  `npm run check` FULLEXIT=0; `affiliate-automation` configurado (clineProviderByStage).
  Estado deixado em `skeleton` — a aprovação é humana (terminal).
- 2026-12-28T23:25:51.567Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha 614dfc51c588; avisos aceitos: 8
