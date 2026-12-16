# Design — AUD-002: agentes Kiro de etapa com subagent e especialistas na raiz

**Repo:** `ai-harness`. **Alvo (IN):** `.kiro/agents/` (gerado por sync-agents).

## Visao geral

| Peca | Hoje | Depois |
| :--- | :--- | :--- |
| `harness-<etapa>.json` (com specialists) | sem `subagent` | `tools += 'subagent'`, `permissions` allow, `toolsSettings.subagent.availableAgents` |
| `<persona>.json` | inexistente na raiz | gerado para cada specialist da etapa (modelo proprio) |
| `StagePrompt` | generico | bloco `## Fan-out (paralelo)` com os nomes |
| `check-agents` | so cobre etapa auto/ausente/orquestrador | + subagent/availableAgents/especialista por etapa com fan-out |

## 1. `src/context/KiroAgentSync.ts`

- `specialistNames(stage, role)`: nomes curtos de `STAGE_CONFIG[stage].specialists` + `role.specialists[].agent`.
- `buildStageAgent`: se `specialists.length > 0`, `tools: [...TOOLS_BY_STAGE[stage], 'subagent']`,
  `permissions.rules` subagent allow, `toolsSettings.subagent.availableAgents: specialists`.
- `specialistFiles(stage, role)`: um `KiroAgentFile` por persona, `path: <persona>.json` (raiz),
  `model: role.specialists[].model ?? role.model`, prompt `prompts/<persona>.md`.
- `plan()`: junta `arquivos` + `especialistas` (dedup por nome) + orquestrador.
- `stagePrompt`: acrescenta `## Fan-out (paralelo)` com os nomes quando ha specialists.

## 2. `src/cli/lessons-commands.ts` (`check-agents`)

Para cada etapa com `STAGE_CONFIG[stage].specialists`:
- exige `'subagent'` em `tools`;
- exige cada nome em `toolsSettings.subagent.availableAgents`;
- exige `<nome>.json` em `.kiro/agents/`.

## 3. Camada 3 (quem consome)

- `check-kiro-agents.mjs`: cobre CA-1..CA-6 (e mutacao: tirar `subagent` do agente de etapa reprova).
- `ai ops kiro sync-agents --emit`: quem grava os arquivos no alvo.

