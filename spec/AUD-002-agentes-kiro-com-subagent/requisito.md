---
id: "AUD-002"
titulo: "Agentes Kiro de etapa com subagent e especialistas na raiz"
tipo: Improvement
persona: Mantenedor do ai-harness / quem usa o chat do Kiro no workspace alvo
prioridade: ALTA
origem: diagnostico pos-AUD-001 (16/12/2026) - so harness-orchestrator tem subagent; agentes de etapa nao delegam
estado: skeleton
---

## História

Como mantenedor do harness, quero que o **agente de etapa** (harness-spec, harness-plan,
harness-qa, harness-review, harness-ship, harness-audit, ...) possa delegar aos especialistas
da sua etapa com `subagent`, e que esses especialistas existam como agentes resolvíveis no
Kiro, para que o chat do Kiro faça o fan-out multi-perspectiva igual ao `ai verify audit --agentes`.

## Contexto (medido em 16/12/2026)

- Só `harness-orchestrator.json` tem `tools: [..., 'subagent']` e
  `toolsSettings.subagent.availableAgents`. Todos os `harness-<etapa>.json` têm
  `tools` sem `subagent` e sem `availableAgents` → a etapa com especialistas declarados
  (`spec` 3, `plan` 1, `qa` 3, `review` 2, `ship` 3, `audit` 4) **não delega** no chat.
- `STAGE_CONFIG[stage].specialists` aponta para caminhos com subpasta
  (`agents/developer/code-reviewer.json`), e `kiro-cli chat --agent developer/code-reviewer`
  falha: **"no agent with name developer/code-reviewer found"** (laudo 70691). O Kiro resolve
  o agente pelo nome na raiz de `.kiro/agents/`, não por caminho.
- `KiroAgentSync.stagePrompt` não menciona os especialistas nem o fan-out; o prompt do
  orquestrador ganhou o bloco (AUD-001), mas o agente de etapa não.

## Regras de negócio

- RN-1: etapa cujo `STAGE_CONFIG[stage].specialists` tem N>=1 recebe `subagent` em `tools`,
  `permissions.rules` subagent allow e `toolsSettings.subagent.availableAgents` com os N
  nomes curtos (persona).
- RN-2: etapa sem specialists (ex.: `debrief`) continua sem `subagent` (ferramenta mínima).
- RN-3: cada especialista vira um agente na **raiz** de `.kiro/agents/<persona>.json`
  (nome = persona), com o modelo próprio declarado em `agents.byStage.<etapa>.specialists[]`
  (ou o do primário se ausente), para `kiro-cli chat --agent <persona>` e o `subagent` resolverem.
- RN-4: `stagePrompt` da etapa cita os especialistas e o fan-out no mesmo turno; o merge
  é do agente da etapa.
- RN-5: `ai ops kiro check-agents` reprova (exit 1) quando uma etapa com specialists não tem
  `subagent`, não lista um especialista em `availableAgents`, ou falta o `<persona>.json`.

## Critérios de aceite

- **CA-1** — When `ai ops kiro sync-agents --emit` roda, the system shall gerar `harness-<etapa>.json` com `subagent` em `tools` para as etapas com specialists.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-2** — When `sync-agents` gera o agente da etapa, the system shall listar os especialistas da etapa em `toolsSettings.subagent.availableAgents`.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-3** — When `sync-agents` gera o agente da etapa, the system shall gravar `<persona>.json` na raiz de `.kiro/agents/` para cada especialista.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-4** — Where a etapa não tem specialists, the system shall não incluir `subagent` no agente de etapa.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-5** — If uma etapa com specialists tem agente sem `subagent`, then `ai ops kiro check-agents` shall reprovar com exit 1.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-6** — When o prompt da etapa é gerado, the system shall citar os especialistas e o fan-out em `## Fan-out (paralelo)`.
  prova: `unit:scripts/check-kiro-agents.mjs`

## Não-objetivos

- Mudar o modelo do orquestrador (`auto`) ou o fluxo de aprovação.
- Gerar especialistas para etapas sem specialists.
- Trocar o mecanismo de `subagent` do Kiro por outro.

## Histórico

- 2026-12-16: spec criada apos emenda no `KiroAgentSync` e no `check-agents`.
