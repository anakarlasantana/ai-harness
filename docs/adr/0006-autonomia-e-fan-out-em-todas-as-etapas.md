# ADR 0006 — Autonomia e fan-out em todas as etapas

- **Estado:** aceito
- **Data:** 2026-12-16
- **Implementa:** AUD-001..AUD-009 (`spec/AUD-00x-*`)

---

## 1. Contexto

O harness tinha **orquestração multi-agente só em algumas etapas** (`review`,
`ship`, `qa`, `spec`, `plan` no CLI) e a auditoria não era etapa de
orquestração (US 70691: 4 especialistas rodando por `kiro-cli chat` em
`shell`, 521,68 créditos, 100% `nao-atribuido`).

Além disso, o fluxo parava em **três gates humanos**: `ai spec approve`,
`ai plan approve` (G2) e `--authorized remote-write` — todos exigindo TTY.
O agente não conseguia levar a demanda do card ao PR sem alguém digitando.

E o tipo de demanda (`agents.byDemand[tipo][etapa]`) era **decorativo**:
`allocatedForStage` era chamado sem `demand`.

## 2. Decisão

### 2.1 Fan-out em **todas** as etapas

`STAGE_CONFIG` declara `specialists` para as **17 etapas**. O fan-out é o
mesmo caminho da auditoria: `Orchestrator.runFanOut` (paralelo, teto
`HARNESS_FANOUT_MAX`), cada especialista no **próprio modelo**
(`agents.byStage.<etapa>.specialists[]`), falha isolada por especialista.

No chat do Kiro, o agente de etapa (`harness-<etapa>`) ganha `subagent` +
`toolsSettings.subagent.availableAgents` e os especialistas são gerados na
**raiz** de `.kiro/agents/<persona>.json` (é como o Kiro resolve o nome).
`debrief` (sem specialists) continua sem `subagent`.

### 2.2 A spec aprovada é o **único gate humano**

- Gate humano: `ai spec approve <id>` (TTY / identidade) — uma vez.
- Depois de `estado: aprovado`, o downstream roda **em auto**, sem nova
  aprovação humana: `ai plan approve --auto` (G2), `ai build code --spec <id> --auto`
  (G1) e a autorização `remote-write` (publicar no card), que passa a aceitar
  `specApproved` (`source: 'spec-aprovada'`).
- `autonomy.enabled: true` no `.harness/context.json` é o **opt-in adicional**
  (libera `--auto` sem o passo humano da spec).

Sem `autonomy.enabled` e sem spec aprovada, `--auto` é recusado — o gate não
some, fica **explícito** quem autorizou (`aprovado_por: harness:auto`,
`aprovado_origem: auto`, `aprovado_terminal: false`).

### 2.3 Roteamento por tipo de demanda (`--demand`)

`--demand <tipo>` (Ticket, Incident, User Story, Improvement) viaja até a
alocação: `agents.byDemand[tipo][etapa]` vence `agents.byStage[etapa]`.

## 3. Consequências

- **Custo atribuível**: os especialistas rodam dentro do `Orchestrator`, e o
  `ai verify audit --agentes` grava a janela em `.harness/audit/windows.json`
  → `ai ops cost --kiro` atribui a `audit` (não `nao-atribuido`).
- **Testes por camada 1** (checks com mutação negativa):
  `check-audit-stage`, `check-audit-fanout`, `check-audit-usage`,
  `check-flow-fanout`, `check-autonomy`, `check-demand-router`
  (além de `check-kiro-agents` e `check-fanout-plan` atualizados).
- **Risco aceito**: `--auto` aprovando por gate de máquina deixa rastro, mas
  não há segundo olhar humano em `plan`/`code` depois da spec aprovada.
  A mitigação é o rastro no frontmatter + o portão determinístico.

## 4. Alternativas descartadas

- *Gate humano em cada etapa*: foi o estado anterior; parava o fluxo e não
  impediu a sessão caríssima da 70691.
- *`--auto` sem opt-in*: descartado — a regra do workspace é que o gate é
  humano, e o alvo precisa declarar que aceita a decisão de máquina.
- *Fan-out por `kiro-cli chat` em `shell`*: descartado — não mede custo nem
  usa o modelo da etapa.
