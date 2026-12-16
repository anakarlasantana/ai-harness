# Plano de Testes — AUD-001 (Auditoria como etapa orquestrada: fan-out real)

**Título:** Auditoria como etapa orquestrada: fan-out real, orquestrador e custo atribuído
**Tipo de demanda:** Improvement
**Branch:** `feat/audit-stage` (a criar) a partir de `main`
**Fontes:** diagnóstico da sessão `47471aef` (US 70691, 16/12/2026); `src/context/stages.ts`;
`src/cli/audit-commands.ts`; `src/core/KiroUsage.ts`; `scripts/check-kiro-agents.mjs`.

## 1. Testabilidade

Tudo é testável por **scripts `check-*.mjs`** (camada 1 — determinística, igual aos demais
checks do harness). Não há UI. Os checks de fan-out usam um **provider fake** (padrão de
`scripts/check-orchestrator-fanout.mjs`), com zero crédito de modelo; os de custo usam
fixtures de `user_turn_metadatas` + `JanelaExecucao` (padrão de `check-kiro-usage.mjs`).
`check:kiro-agents` usa um workspace `mkdtemp` e chama o CLI (`dist/index.js`).

## 2. Requisitos consolidados

| ID | Requisito | Origem |
| :--- | :--- | :--- |
| CA-1 | `audit` é `StageName` e `STAGE_CONFIG.audit` com 4 especialistas | diagnosis; `stages.ts` |
| CA-2 | `ai ops alloc` lista `audit` com fan-out (4 esp.) | `AgentAllocator.table` |
| CA-3 | Modelo próprio do especialista; `tier: fast` recusado em julgamento | `AgentAllocator.resolveSpecialists` |
| CA-4 | `ai verify audit <ID> --agentes` roda `runFanOut` e grava `<persona>.md` | `audit-commands.ts` |
| CA-5 | Falha/timeout de 1 especialista não derruba os demais nem o veredito | mesmo |
| CA-6 | Janela de execução -> `ai ops cost --kiro` atribui a `audit` | `KiroUsage.atribuirEtapa` |
| CA-7 | `sync-agents --emit` gera `harness-audit.json` e `harness-debrief.json` (não `auto`) | `KiroAgentSync` |
| CA-8 | Etapa de `byStage` sem agente => `check-agents` exit 1 | `lessons-commands.ts` |
| CA-9 | Docs (`glossario`, `auditoria`, `arquitetura`) atualizados; `check:cli`/`check:docs` passam | `scripts/check-docs.mjs` |
| CA-10 | `npm run check` exit 0 (suíte existente verde) | `package.json` |

## 3. Mapa de impacto

| Área | Por que é afetada | CT(s) de regressão |
| :--- | :--- | :--- |
| `src/context/stages.ts` | `StageName` e `STAGE_CONFIG` ganham `audit` | CT-001, CT-002 |
| `src/context/FanOutPlan.ts` | `buildFanOutPlan('audit')` passa a devolver 4 esp. | CT-002 |
| `src/context/KiroAgentSync.ts` | gera 2 agentes novos no alvo | CT-007 |
| `src/cli/command-registry.ts` | `stagePersona` (mapa exaustivo) | CT-001 |
| `src/cli/audit-commands.ts` | nova flag `--agentes` | CT-004, CT-005 |
| `src/core/KiroUsage.ts` | `loadWindows` + `atribuirEtapa` | CT-006 |
| `scripts/check-fanout-plan.mjs` | passa a exigir fan-out em `audit` | CT-002 |
| `scripts/check-kiro-agents.mjs` | fixture com `audit` e `debrief` | CT-007, CT-008 |
| `docs/*.md` | superfície e docs | CT-009 |

## 4. Abordagem

| Nível | Execução |
| :--- | :--- |
| Unitário | `node scripts/check-audit-stage.mjs`, `check-audit-fanout.mjs`, `check-audit-usage.mjs` |
| Suíte | `npm run build && npm run typecheck && npm run check` |

Critérios de saída: todos os checks verdes (inclusive os novos `check:audit-stage`,
`check:audit-fanout`, `check:audit-usage`), e `ai ops kiro check-agents` exit 0 no alvo IN.

## 5. Casos de teste

| ID | Caso | Módulo | Prioridade | Tipo | Caminho | Resposta | Requisito | Perfil | Tema |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | `audit` em `StageName` e `STAGE_CONFIG.audit` com persona e 4 specialists | `stages.ts` | Crítica | unit | feliz | n/a | CA-1 | n/a | n/a |
| CT-002 | `buildFanOutPlan('audit')` devolve 4 esp. e `alloc` mostra `audit` | `FanOutPlan.ts` | Crítica | unit | feliz | n/a | CA-1, CA-2 | n/a | n/a |
| CT-003 | `resolveSpecialists('audit')` usa modelo próprio e recusa `tier: fast` | `AgentAllocator.ts` | Crítica | unit | triste | n/a | CA-3 | n/a | n/a |
| CT-004 | `runFanOut` chamado com 4 esp.; `<persona>.md` gravado | `AuditFanOut.ts` | Crítica | unit | feliz | n/a | CA-4 | n/a | n/a |
| CT-005 | Falha de 1 especialista -> `status: erro`, os outros 3 continuam | `AuditFanOut.ts` | Crítica | unit | triste | n/a | CA-5 | n/a | n/a |
| CT-006 | Janela gravada -> `atribuirEtapa` devolve `etapa: 'audit'` | `KiroUsage.ts` | Crítica | unit | feliz | n/a | CA-6 | n/a | n/a |
| CT-007 | `sync-agents --emit` cria `harness-audit.json` e `harness-debrief.json` sem `auto` | `KiroAgentSync.ts` | Crítica | unit | feliz | n/a | CA-7 | n/a | n/a |
| CT-008 | Etapa `byStage` sem agente -> `check-agents` exit 1 | `lessons-commands.ts` | Crítica | unit | triste | n/a | CA-8 | n/a | n/a |
| CT-009 | Glossário + docs citam `--agentes` e `audit`; `check:cli`/`check:docs` verdes | `docs/*.md` | Alta | unit | regressao | n/a | CA-9 | n/a | n/a |
| CT-010 | `npm run check` exit 0 com os novos checks | `package.json` | Crítica | unit | regressao | n/a | CA-10 | n/a | n/a |

## 6. Cenários BDD (em pt-BR)

- **CT-003** — Dado `agents.byStage.audit.specialists` com `code-reviewer` em `gpt-5.6-luna` e
  `security-auditor` em `glm-5`, quando `resolveSpecialists('audit')` roda, então cada um tem o
  seu modelo; quando um especialista declara `tier: fast`, então a trava de julgamento o eleva.
- **CT-005** — Dado que o especialista `security-auditor` lança erro (timeout/credential), quando
  `runFanOut` termina, então existe `security-auditor.md` com `status: erro` e os outros 3 têm
  `status: ok`; o comando termina sem derrubar os demais.
- **CT-006** — Dado uma janela `{etapa:'audit', persona:'audit', inicio:'10:00', fim:'10:30'}` e
  um turno com fim `10:15`, quando `atribuirEtapa` roda, então o turno tem `etapa: 'audit'` e
  `atribuicao: 'execucao'`, e `porEtapa` não o lista como `nao-atribuido`.

## 7. Limitações e dispensas

- `n/a resposta:variantes-de-resposta`: não é fluxo de resposta de usuário (é CLI de auditoria).
- `n/a tela/permissao/teclado`: sem UI; o comando é de linha de comando.
- `n/a jornada`: a prova é por checks unitários (camada 1), sem jornada de browser.

## 8. Rastreio

| CA | CT | Prova |
| :--- | :--- | :--- |
| CA-1 | CT-001, CT-002 | `unit:scripts/check-audit-stage.mjs` |
| CA-2 | CT-002 | `unit:scripts/check-audit-stage.mjs` |
| CA-3 | CT-003 | `unit:scripts/check-audit-stage.mjs` |
| CA-4 | CT-004 | `unit:scripts/check-audit-fanout.mjs` |
| CA-5 | CT-005 | `unit:scripts/check-audit-fanout.mjs` |
| CA-6 | CT-006 | `unit:scripts/check-audit-usage.mjs` |
| CA-7 | CT-007 | `unit:scripts/check-kiro-agents.mjs` |
| CA-8 | CT-008 | `unit:scripts/check-kiro-agents.mjs` |
| CA-9 | CT-009 | `unit:scripts/check-docs.mjs` |
| CA-10 | CT-010 | `unit:scripts/check-fanout-plan.mjs` |
