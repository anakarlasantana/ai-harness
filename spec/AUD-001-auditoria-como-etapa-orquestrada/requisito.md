---
id: "AUD-001"
titulo: "Auditoria como etapa orquestrada: fan-out real, orquestrador e custo atribuido"
tipo: Improvement
persona: Mantenedor do ai-harness / time que audita HUs no workspace alvo
prioridade: ALTA
origem: diagnostico da sessao 47471aef (US 70691, 16/12/2026) - 521,68 creditos, 100% auto/nao-atribuido
estado: skeleton
---

## História

Como mantenedor do harness, quero que a auditoria de uma HU seja uma **etapa orquestrada**
(com fan-out de especialistas, modelos proprios e agente de etapa), para que o julgamento
multi-perspectiva nao dependa de `shell` + `kiro-cli chat` improvisado e para que o custo
apareca atribuido por etapa e persona.

## Contexto (medido em 16/12/2026)

- A sessao real da US 70691 rodou em `agent_name: kiro_default`, `model: auto`, 10 turnos,
  **521,68 creditos** - 100% `nao-atribuido`. O turno 8 consumiu **367,01 creditos (70%)**,
  292 requisicoes, contexto a 75,7% e `CONTENT_LENGTH_EXCEEDS_THRESHOLD` no log do Kiro.
- `grep subagent` no `.jsonl` da sessao: **0** ocorrencias. O orquestrador
  (`harness-orchestrator`, que tem `subagent`) nao foi usado.
- Os 4 especialistas (`code-reviewer`, `security-auditor`, `architecture-reviewer`,
  `test-engineer`) rodaram **em `shell`**: `kiro-cli chat --agent ... --no-interactive`
  em loop `&` (2 rodadas). As sessoes-filhas nascem sem `metering_usage` -> **custo nao medido**.
- `src/context/stages.ts` -> `StageName` **nao tem `audit`**; `agents.byStage` tem 13 chaves,
  sem `audit`; `ai verify audit` (2163 linhas) **nao importa `Orchestrator`** -> auditoria e
  100% deterministica, sem modelo.
- `ai ops kiro check-agents` falha: **`debrief` esta em `byStage` sem `harness-debrief.json`**
  (etapa `debrief` foi adicionada ao contrato depois do ultimo `sync-agents --emit`).

## Regras de negócio

- RN-1: A auditoria ganha uma **etapa `audit`** no harness, com fan-out de especialistas e
  **modelo proprio por especialista** (politica no `.harness/context.json` do alvo, nao no `src/`).
- RN-2: O fan-out da auditoria **nao** muda o veredito deterministico (`--plan/--run/--gate/--laudo`):
  ele produz o **julgamento multi-perspectiva** (achados) como artefato anexo
  (`qa-harness/laudos/<ID>-agentes-<data>/`).
- RN-3: O custo dos especialistas passa a ser **medido** quando o fan-out roda por
  `Orchestrator.runFanOut`, e a etapa `audit` registra a janela de execucao para atribuicao
  (`JanelaExecucao` lida por `KiroUsage`).
- RN-4: O gate `ai ops kiro check-agents` deve passar: toda etapa de `agents.byStage` tem seu
  `harness-<etapa>.json` gerado por `ai ops kiro sync-agents --emit` (inclui `debrief` e `audit`).
- RN-5: O chat da auditoria **nao** pode rodar em `kiro_default`/`auto`: a etapa `audit` e agente
  de etapa com modelo declarado (nunca `auto`).
- RN-6: Nada de prosa sozinha: cada regra vira `check-*.mjs` com **mutacao negativa**
  (Tan 2:58), no padrao dos checks existentes.

## Critérios de aceite

- **CA-1** — The system shall declarar `audit` como `StageName` e `STAGE_CONFIG.audit` com `specialists` (code-reviewer, security-auditor, architecture-reviewer, test-engineer) e `persona`.
  prova: `unit:scripts/check-audit-stage.mjs`
- **CA-2** — When `ai ops alloc` e executado, the system shall listar `audit` com agente, modelo e coluna `fan-out` com os 4 especialistas.
  prova: `unit:scripts/check-audit-stage.mjs`
- **CA-3** — Where `agents.byStage.audit.specialists[]` declara modelos, the system shall usar o modelo proprio de cada especialista e recusar `tier: fast` em etapa de julgamento.
  prova: `unit:scripts/check-audit-stage.mjs`
- **CA-4** — When `ai verify audit <ID> --agentes` e executado, the system shall rodar `Orchestrator.runFanOut` com os 4 especialistas em paralelo e gravar cada saida em `qa-harness/laudos/<ID>-agentes-<data>/<persona>.md`.
  prova: `unit:scripts/check-audit-fanout.mjs`
- **CA-5** — If um especialista falhar ou estourar timeout, then the system shall registrar o motivo e continuar com os demais, sem derrubar o veredito deterministico.
  prova: `unit:scripts/check-audit-fanout.mjs`
- **CA-6** — When a etapa `audit` roda pelo orquestrador, the system shall registrar a janela de execucao (inicio/fim/persona) e o `ai ops cost --kiro --demanda <ID>` deve atribuir os turnos a `audit`.
  prova: `unit:scripts/check-audit-usage.mjs`
- **CA-7** — When `ai ops kiro sync-agents --emit` e executado, the system shall gerar `harness-audit.json` e `harness-debrief.json` sem `model: auto`, e `ai ops kiro check-agents` deve sair 0.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-8** — If `agents.byStage` declara uma etapa sem agente gerado, then `ai ops kiro check-agents` shall reprovar com exit 1 e citar o comando de correcao.
  prova: `unit:scripts/check-kiro-agents.mjs`
- **CA-9** — The system shall documentar no `docs/glossario.md` e `docs/auditoria.md` a etapa `audit` com fan-out, e `check:cli` + `check:docs` devem passar.
  prova: `unit:scripts/check-docs.mjs`
- **CA-10** — The system shall manter a suite existente verde: `npm run check` termina com exit 0, incluindo `check:fanout-plan`, `check:alloc-specialists`, `check:orchestrator-fanout` e `check:kiro-usage`.
  prova: `unit:scripts/check-fanout-plan.mjs`

## Não-objetivos

- Reescrever o ciclo deterministico de auditoria (`--branch/--impact/--plan/--run/--visual-matrix/--laudo/--gate/--autonomous`).
- Mudar o contrato do alvo alem de **adicionar** `agents.byStage.audit` e rodar `sync-agents --emit`.
- Publicar no card do Azure (continua exigindo autorizacao humana).
- Remover o caminho `kiro-cli chat` em shell do prompt do `auditoria-in` como opcao manual: o caminho oficial passa a ser `ai verify audit --agentes`.
- Reduzir custo por modelo barato em etapa de julgamento (proibido pelo `AgentAllocator`).

## Historico

- 2026-12-16: spec criada a partir do diagnostico da sessao 47471aef (US 70691).
