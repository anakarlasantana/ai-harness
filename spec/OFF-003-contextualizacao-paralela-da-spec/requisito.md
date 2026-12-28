---
id: OFF-003
titulo: Contextualizacao e planejamento paralelos da spec (fan-out no spec/plan)
tipo: Improvement
persona: Quem planeja a demanda no harness (chat do orquestrador ou CLI)
prioridade: ALTA
origem: pedido de 28/12/2026 - a fase de contextualizacao/planejamento que abre a spec deve ser
  orquestrada (paralela, rapida, otimizada) e usar as regras do repositorio
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-28T23:25:51.273Z
aprovado_sha: 9899a719295317683b4c6f489b0153fe85345b75c3b689718be8d24bb3a05549
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
---

## História

Como quem planeja uma demanda no harness, quero que **a contextualização que abre a spec**
(ler o card, entender a demanda, olhar o código/riscos/lições e decidir a abordagem) seja
**orquestrada em paralelo** — com o fan-out dos especialistas da etapa `spec` e dentro do
próprio `requisito.md` (sem arquivo novo) — para a spec nascer com contexto e critérios
candidatos, de forma rápida e otimizada.

## Contexto (medido em 28/12/2026)

- `ai spec new <id> "<titulo>"` cria `requisito.md` esqueleto + `plano-de-teste.md` e anexa o
  **contexto direcional** (`KnowledgeRouter`), 0 crédito — mas não lê o card.
- `ai spec draft <id>` (AUD-003) roda `runStage({stage:'spec'})` com fan-out paralelo de
  `context-gatherer`, `risk-analyst`, `test-engineer` (`STAGE_CONFIG.spec.specialists`).
- `ai plan draft <id>` (AUD-004) roda o fan-out do `plan` (`estimation-analyst`).
- `ai ops demand briefing <id>` monta o briefing do card (tipo, filhas→repo, critérios, prova).
- O `spec draft` não recebe o briefing do card nem grava a **decisão de abordagem**; o
  `requisito.md` nasce sem `## Abordagem` e sem CA candidatos.
- No alvo `IN`: `agents.byStage.spec.specialists` = `context-gatherer` (glm-5),
  `risk-analyst` (glm-5), `test-engineer` (gpt-5.6-luna); `plan` = `estimation-analyst` (glm-5).

## Regras de negócio

- RN-1: `ai spec new <id> "<titulo>" --card <n>` anexa ao `requisito.md` o **excerto do card**
  (tipo, filhas→repo, critérios, prova), as **lições** e o **baseline** — **determinístico,
  0 crédito**. Sem `--card`, o comportamento atual se mantém.
- RN-2: `ai spec draft <id>` roda **fan-out paralelo** dos especialistas de `spec`
  (`context-gatherer ∥ risk-analyst ∥ test-engineer`, cada um no seu modelo, teto
  `HARNESS_FANOUT_MAX`) recebendo o **contexto comum**: briefing do card + mapa direcional +
  subgrafo + lições + baseline.
- RN-3: o resultado de `spec draft` grava em `requisito.md` **CA candidatos** (rascunho, sem
  `prova:`) e uma seção **`## Abordagem`** (opções, escopo/não-escopo, riscos, próximo passo) —
  **dentro do próprio `requisito.md`; sem arquivo novo**.
- RN-4: `ai plan draft <id>` consome a `## Abordagem` e o fan-out do `plan` (com
  `estimation-analyst` quando declarado); grava `desenho.md`/`tarefas.md`.
- RN-5: **a interação é do chat**: o `spec draft` não pergunta nada; `ai spec review` continua
  cobrando `prova:` nos CA; só `ai spec approve` (TTY) aprova; `--auto` só com `autonomy.enabled`.
- RN-6: **genérico**: os especialistas, modelos e regras vêm do `.harness/context.json` do alvo
  (`agents.byStage.spec.specialists`, `agents.routing`, `demands.*`); defaults no harness.
- RN-7: observabilidade: `spec draft`/`plan draft` emitem `stage`/`agent` com `traceId=<ID>`
  (visível no `/api/now` e, com o OFF-002, no office).
- RN-8: o prompt do orquestrador (Kiro e Cline) passa a ter a regra **"pedido novo"**:
  `ai ops demand briefing <card>` → `ai spec new ... --card` → `ai spec draft` (fan-out no
  mesmo turno) → `ai spec review` → **parar** e pedir aprovação → `ai spec approve`.

## Critérios de aceite

- **CA-1** — When `ai spec new <id> "<t>" --card <n>` roda com um card em fixture, the system shall anexar briefing+lições+baseline ao `requisito.md` sem chamar modelo.
  prova: `unit:scripts/check-spec-draft.mjs`
- **CA-2** — When `ai spec draft <id>` roda, the system shall fazer fan-out paralelo dos especialistas de `spec` (cada um no seu modelo) recebendo o contexto comum (briefing/mapa/grafo/lições/baseline).
  prova: `unit:scripts/check-spec-draft.mjs`
- **CA-3** — When `ai spec draft <id>` conclui, the system shall gravar `## Abordagem` e CA candidatos no `requisito.md`; `ai spec review` continua exigindo `prova:`.
  prova: `unit:scripts/check-spec-draft.mjs`
- **CA-4** — When `ai plan draft <id>` roda, the system shall usar a `## Abordagem` e o `estimation-analyst` quando declarado.
  prova: `unit:scripts/check-plan-draft.mjs`
- **CA-5** — When o prompt do orquestrador é gerado (Kiro e Cline), the system shall conter a regra "pedido novo: briefing → spec new --card → spec draft → review → parar para aprovação".
  prova: `unit:scripts/check-spec-draft.mjs`
- **CA-6** — When os docs são lidos, the system shall documentar a fase (spec new --card, spec draft fan-out, `## Abordagem`, plan draft); `npm run check` verde.
  prova: `unit:scripts/check-docs.mjs`

## Não-objetivos

- Criar arquivo `demanda.md`/`abordagem.md` separado.
- Criar um comando de intake novo.
- Mudar o gate humano (`spec approve` continua TTY).

## Histórico

- 2026-12-28: spec criada apos pedido de orquestrar a contextualizacao/planejamento da spec.
- 2026-12-28T23:25:51.273Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha 9899a7192953; avisos aceitos: 6
