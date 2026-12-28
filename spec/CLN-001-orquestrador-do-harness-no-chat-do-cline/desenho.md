# Desenho — CLN-001: Orquestrador do harness no chat do Cline

**Repo:** `ai-harness`. **Alvo:** `.cline/agents/` + `.clinerules/` (gerado).

## Visao geral

| Peça | Hoje | Depois |
| :--- | :--- | :--- |
| `.cline/agents/harness-<etapa>.yaml` | inexistente | gerado por `ai ops cline sync-agents --emit` (providerId+modelId do contrato) |
| `.cline/agents/harness-orchestrator.yaml` | inexistente | gerado (orquestrador com prompt = `orchestratorPrompt`) |
| `.clinerules/harness-roteamento.md` | bloco umbrella | + bloco ORQUESTRADOR (marcadores próprios) com a tabela etapa→agente→modelo→provedor |
| `ProviderHookTable.cline.delegationTools` | `[]` | `['spawn_agent']` |
| `ai ops cline` | inexistente | `sync-agents --emit`, `check-agents`, `orchestrator-prompt` |

## 1. `src/context/ClineAgentSync.ts`

- lê `agents.byStage` (e `providerByStage` no `LocalContextLoader`);
- `plan()` → um `ClineAgentFile` por etapa (`harness-<etapa>.yaml`) + `harness-orchestrator.yaml`;
- YAML = frontmatter (`name`, `description`, `tools`, `skills?`, `providerId?`, `modelId`, `maxIterations?`) + corpo markdown (prompt);
- `providerId` vem de `providerByStage[stage]` (schema existente); ausente → omite (herda do chat);
- `orchestratorPrompt()`: o mesmo do Kiro, com a tabela da etapa + "antes de responder, delegue à tool `harness-<etapa>`";
- `renderOrchestratorBlock()`: o bloco que o `umbrella sync` mescla no `.clinerules/` (com marcadores `harness:orchestrator:start/end`).

## 2. `src/context/ProviderHookTable.ts`

`cline.delegationTools = ['spawn_agent']`. O hook passa a gravar o agente delegado
(`<agente>@cline`, parentId) quando o Cline chamar `spawn_agent` (ainda não há
tool `harness-*` no Cline — a delegada vem do `spawn_agent`).

## 3. `src/cli/lessons-commands.ts` — `ai ops cline`

- `sync-agents --emit`: gera `.cline/agents/*.yaml` (idempotente);
- `check-agents`: reprova (exit 1) se faltar YAML de etapa, `modelId` vazio,
  `providerId` não declarado em `umbrella.providers` (ou em `providerByStage`),
  ou se o bloco ORQUESTRADOR não estiver no `.clinerules/harness-roteamento.md`;
- `orchestrator-prompt`: imprime o prompt do orquestrador (para `cline -s "$(…)"`).

## 4. Camada de teste (quem consome)

- `scripts/check-cline-agents.mjs`: CT-001..CT-010 (com mutação negativa).
- `package.json` → `check:cline-agents` no `check:all`.
- `docs/glossario.md`: as linhas de `ai ops cline`.

## Riscos anotados

- O Cline não tem `defaultAgent`: a "obrigação de delegar" é o system prompt
  (regra injetada, custo 0); o runtime não pode ser garantido por código — daí
  o CT-010 medir **artefato** (transcript com `spawn_agent`) e devolver
  `nao_verificado` sem ele.
- `providerByStage` reusado (sem campo novo) — mudança de 2 linhas no loader já
  existente.
