# Design — AUD-001: auditoria como etapa orquestrada (fan-out real)

**Repo:** `ai-harness` (fabrica). **Alvo (IN):** `.harness/context.json` (`agents.byStage.audit`) e
`.kiro/agents/harness-audit.json` + `harness-debrief.json` (gerados por `sync-agents --emit`).
**Branch sugerida:** `feat/audit-stage` a partir de `main`.

## Visao geral

| Peca | Hoje | Depois |
| :--- | :--- | :--- |
| `StageName` / `STAGE_CONFIG` | sem `audit` | `audit` com `persona: 'audit'` e 4 `specialists` |
| `ai ops alloc` | nao lista `audit` | lista `audit` + fan-out (4 esp.) |
| `ai verify audit --agentes` | nao existe | roda `Orchestrator.runFanOut` (primario + 4 especialistas, `Promise.all`, teto `HARNESS_FANOUT_MAX`) e grava `<persona>.md` + `diff.patch` |
| Custo | turnos da auditoria = `nao-atribuido` | janela de execucao -> `atribuirEtapa` devolve `audit` |
| `harness-debrief.json` | ausente -> `check-agents` exit 1 | gerado pelo `sync-agents --emit` |
| `prompt do auditoria-in` | manda rodar `kiro-cli chat` em shell | aponta `ai verify audit --agentes` |

## Camada 3 (quem consome / e afetado)

| Ponto | Relacao | Cuidado |
| :--- | :--- | :--- |
| `src/context/FanOutPlan.ts` | `buildFanOutPlan('audit', ...)` deriva os especialistas de `STAGE_CONFIG.audit.specialists` | nada a mudar alem de `stages.ts` |
| `src/context/KiroAgentSync.ts` | gera `harness-audit.json` e `harness-debrief.json` a partir de `byStage` | `TOOLS_BY_STAGE.audit = ['read','shell']`; `debrief` hoje cai em `['read']` (ok) |
| `src/core/KiroUsage.ts` | `personaDaSessao` ja mapeia `auditoria-in`/`harness-audit` -> `audit`; `atribuirEtapa` usa janelas | precisa **ler** as janelas gravadas (`JanelaExecucao`) |
| `src/cli/command-registry.ts` | `stagePersona()` tem mapa `Record<StageName, string>` exhaustivo | adicionar `audit: 'audit'` |
| `scripts/check-fanout-plan.mjs` | assere `review/ship/spec/qa/plan` com fan-out e `code` sem | estender para `audit` |
| `scripts/check-orchestrator-fanout.mjs` | prosa do alvo em `../IN` | atualizar `auditoria-in.json`/`auditoria-completa.md` |
| `.harness/context.json` do IN | `agents.byStage` sem `audit` | adicionar `audit` + `specialists` com modelo proprio |

## 1. `src/context/stages.ts`

```ts
// StageName += 'audit'
audit: {
  agentPath: 'agents/developer/test-engineer.json',
  skills: ['dev-code-review-and-quality', 'dev-test-driven-development'],
  persona: 'audit',
  specialists: [
    'agents/developer/code-reviewer.json',
    'agents/developer/security-auditor.json',
    'agents/techlead/architecture-reviewer.json',
    'agents/developer/test-engineer.json',
  ],
},
```

`STAGE_CONFIG.specialists` e a lista de **caminhos de agente** (padrao ja usado por `qa`/`review`).
O `persona` do primario e `audit` (o `personaDaSessao` do `KiroUsage` ja reconhece `harness-audit`).

## 2. `src/context/KiroAgentSync.ts`

- `TOOLS_BY_STAGE.audit = ['read', 'shell']` (o auditor le e roda `ai verify audit`; nao escreve codigo).
- `STAGE_BRIEF.audit = { papel: 'Julga a cobertura dos criterios e aponta o que nao tem prova.', saida: 'achados por severidade com arquivo:linha' }`.

## 3. `ai verify audit <ID> --agentes` (`src/cli/audit-commands.ts` + `src/audit/AuditFanOut.ts`)

- Nova funcao pura `src/audit/AuditFanOut.ts` (testavel sem provider real):
  - `buildAuditSpecialists(stageConfig, allocSpecialists)` -> `SpecialistSpec[]`
  - `writeAgentReports(dir, results)` -> grava `<persona>.md` (cabecalho + texto)
- Flags novas no comando `audit`: `--agentes` (e `--timeout-ms <n>` opcional).
- Fluxo:
  1. `diff.patch` do repo/repos em `qa-harness/laudos/<ID>-agentes-<YYYY-MM-DD>/`.
  2. Monta `RunOptions` (provider do `buildSession`, `assembler`, `mcp`, `registry`, `taskMemory`), `stage: 'audit'`.
  3. `Orchestrator.runFanOut(runOpts, specialistDefs, opts.sequential)`.
  4. Para cada especialista: **try/catch** — falha/timeout vira `<persona>.md` com `status: erro` e o motivo; o loop continua (CA-5).
  5. Grava tambem `indice.json` com persona/modelo/credito/duracao/status (opcional, ajuda o laudo).
- O `--agentes` **nao** substitui `--auditar`: pode rodar antes/depois; nao muda laudo/gate.

## 4. Atribuicao de custo (CA-6)

- O `--agentes` grava uma **janela** em `.harness/audit/windows.json`
  (`[{ etapa:'audit', persona:'audit', inicio, fim }]`) — `JanelaExecucao` que o `KiroUsage.atribuirEtapa` ja aceita.
- `KiroUsage` (ou quem chama `atribuirEtapa`) precisa carregar esse arquivo: novo `loadWindows(root) -> JanelaExecucao[]`;
  usado em `ai ops cost --kiro` (`src/cli/lessons-commands.ts`).
- Quando o fan-out rodar, os turnos dos especialistas tambem caem dentro da janela
  (inicio <= fim), entao `porEtapa.audit` passa a existir.

## 5. Gate `check-agents` (CA-7/CA-8)

Nada a mudar no `check-agents` (ele ja reprova etapa de `byStage` sem `harness-<etapa>.json`).
A correcao dos dois casos (`debrief`, `audit`) e rodar `ai ops kiro sync-agents --emit` no alvo
depois de `audit` entrar em `byStage` + `STAGE_CONFIG`.
`scripts/check-kiro-agents.mjs` ganha assercao com `audit` e `debrief` na fixture.

## 6. Documentacao (CA-9)

- `docs/glossario.md`: linha `ai verify audit --agentes` (status `implementado`).
- `docs/auditoria.md` §Fan-out: citar `audit` na lista de etapas.
- `docs/arquitetura.md` tabela `STAGE_CONFIG.specialists`: incluir `audit`.

## 7. Contrato do alvo (IN)

`agents.byStage.audit`:
```json
{
  "agent": "test-engineer", "model": "glm-5", "tier": "strong", "effort": "medium",
  "specialists": [
    { "agent": "code-reviewer", "model": "gpt-5.6-luna", "tier": "strong", "effort": "high" },
    { "agent": "security-auditor", "model": "glm-5", "tier": "strong", "effort": "high" },
    { "agent": "architecture-reviewer", "model": "glm-5", "tier": "strong", "effort": "medium" },
    { "agent": "test-engineer", "model": "glm-5", "tier": "strong", "effort": "medium" }
  ]
}
```
