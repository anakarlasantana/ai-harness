# Arquitetura do ai-harness

O harness é o **compilador de confiança**: recebe intenção e produz artefatos
verificáveis. Ele não decide *o que* construir — decide *como* garantir que o
agente acerte, e o que impede o mesmo erro de voltar.

## 0. Mapa visual da arquitetura atual

```
                    ┌─ chat: Kiro · Cline · Claude · Cursor (hooks de sessão)
                    ▼
              ai  (CLI do harness) ──────── lê a política ────────▶ .harness/context.json (alvo)
                    │
   FLUXO CLÁSSICO ──┤  spec → plan → build code/review/ship → verify (ready · e2e · audit) → gate (TTY)
                    │
   EXPANSÃO ────────┤  ai run:  PlanToGraph → TaskGraph (deps · waves)
   (ai run)         │              → TaskRunner (maxParallel · worktree por tarefa)
                    │              → VerificationEngine (diff no escopo)
                    │              → IntegrationManager (1 commit por tarefa)
                    │              → Consolidator (relatório por tarefa · allFinal)
                    │
   AGENTES ─────────┤  Triage · Supervisor · AgentManager · Limits · GrantDescriptor
                    │  runtimes: in-process · isolated · cli (agents.cli)
   FERRAMENTAS ─────┤  ToolRegistry → permissão → ArgValidator → ToolExecutor
                    │  adapters: MCP · nativa (repo_map/tools_search) · CLI · HTTP
   SEGURANÇA ───────┤  PolicyStore · CredentialBroker · ExecutionSandbox (bwrap)
                    │  ApprovalService (TTY) · AuditLog · Redactor
   OTIMIZAÇÃO ──────┤  ModelRouter · BudgetGuard · HistoryCompactor · ToolDiscovery (BM25)
                    │
                    ├── HTTP (wire openai/claude) ──▶ provedor (endpoint declarado)
                    └── CLI do alvo (agents.cli) ──▶ cline · kiro-cli · claude · codex …
```

As duas pontas vêm do **contrato do alvo**: o endpoint/modelo (`agents.*`, `.env`) e o
CLI (`agents.cli`) — nada fixo no `src/` (`check-genericity`). O fluxo clássico e a
expansão compartilham a mesma base de segurança e de ferramentas.

## 1. Princípio central: a pirâmide da confiança

De Lauren Tan ("All Code Is Slop (Except Mine)", AI Engineer CODE 2026, 2:02):

```
1. código determinístico            API · arquitetura · refactor · lint
                                    tipos · compiladores · testes      ← MAIS FORTE
2. verificação em runtime/formal    rodar o produto, observar
3. prosa                            regras · skills · AGENTS.md        ← MAIS FRACO
```

> "Turn a correction into a **deterministic check** instead of another line in
> AGENTS.md." (2:58)

**Consequência para este repositório:** toda correção de agente vira artefato da
camada 1, nunca uma linha a mais de prosa. É por isso que `LessonPromoter`
existe, por isso `ProseAuditor` mede a dívida de prosa, e por isso cada defeito
encontrado na construção deste módulo virou um `check-*.mjs`.

## 2. A fronteira de três camadas (a regra que organiza tudo)

A decisão que permite o mesmo binário servir Kiro, Cline, Claude, Codex — e o
próximo produto do time:

| Onde | O que fica | Dono | Exemplo |
| :--- | :--- | :--- | :--- |
| **`src/`** (fábrica) | **algoritmo**: como medir, comparar, decidir | este repositório | `ImpactAnalyzer` percorre diff → chamador → rota → tela |
| **`.harness/context.json`** (alvo) | **política**: o que é pronto, quais comandos, quantas rodadas, o que é proibido | o serviço | "no IN, sprint é `Sprint-(\d{4}-\d{3})`" |
| **`.kiro/hooks/`** (alvo) | **interceptação**: bloquear antes da ação, exigir revisão ao terminar | o runtime do agente | `guard.sh` (88 linhas) chama `ai verify audit --expectations` |

> **Regra de negócio no harness ⇒ a declaração vazou.**
> **Decisão de engenharia que exige editar `src/` no alvo ⇒ não é do serviço.**
> `check-genericity` reprova nome de produto em `src/`.

Prova prática: um segundo workspace roda o ciclo completo com **zero linha de
código nova** — só um `context.json` diferente (outro padrão de CT, outra rota,
outras regras de bloqueio, outra base de branch).



## 3. Os quatro estágios do fluxo

```
1. REQUISITO      card (ADO) → spec → plano de testes
                  gate humano (TTY) + DoR de máquina + cobertura do card
        ↓
2. IMPLEMENTAÇÃO  TDD / prove-it: teste que falha antes, passa depois
                  diff pequeno, uma tarefa por wave
        ↓
3. VERIFICAÇÃO    determinístico (0 crédito) → runtime (probes, e2e) → julgamento
                  ← é aqui que `src/audit/` vive
        ↓
4. FECHAMENTO     laudo com portão + lição promovida a check
                  hook `Stop` não deixa terminar com portão pendente
```

## 3.1 Multi-agente (fan-out) e alocação por especialista

O harness tem **fan-out paralelo** (`Orchestrator.runFanOut`): a etapa roda o
primário **junto** com especialistas (um `Promise.all`, teto `HARNESS_FANOUT_MAX`,
default 3) e funde os relatórios.

| Peça | Papel |
| :--- | :--- |
| `STAGE_CONFIG.specialists` | **quais** especialistas cada etapa tem (fan-out). Hoje: todas as etapas (`spec`, `plan`, `code`, `qa`, `e2e`, `rework`, `sync`, `review`, `ship`, `simplify`, `constraints`, `webperf`, `debug`, `design`, `design-review`, `design-code`, `audit`) |
| `AgentRouter` | `agents.routing[]` — persona por área do diff (regex sobre o caminho → agent/model); sem regra, persona da etapa |
| `agents.byStage.<etapa>.specialists[]` | **política** do alvo: o **modelo próprio** de cada especialista (`AgentAllocator.resolveSpecialists`) |
| `FanOutPlan` | o *guide*: mostra o plano (agentes, paralelo/sequencial, modelo) no `--dry-run` e no `ai ops alloc` |
| `HARNESS_FANOUT_MAX` | teto de concorrência do fan-out (semáforo) |
| `--sequential` | modo econômico: especialistas em série |

**Regras** (elas existem porque um defeito as originou):

1. O especialista usa o **próprio** modelo; sem declaração herda o do primário (antes herdar o do primário em `spec` = 3× o modelo mais caro — custo descontrolado).
2. Etapa de julgamento (`spec`, `plan`, `review`, `rework`, `ship`, `constraints`) **não** aceita `tier: fast` no especialista (trava do `AgentAllocator`).
3. Especialista com `enableTools: true` recebe `McpManager` **isolado** (o `run()` faz `start()/killAll()`; compartilhado, um mataria o server do outro).
4. Fan-out **não** fica mais barato por ser paralelo: o crédito é o mesmo; o ganho é **latência** (medido em `scripts/bench-fanout.mjs`: ~3,7× mais rápido com 4 agentes).

**Medição:** `ai ops cost` (esperado), `ai ops cost --kiro` (real por etapa/persona),
`ExecutionRecord.durationMs` (tempo) e `scripts/bench-fanout.mjs` (simulação, 0 crédito).

> Rework 72439 (HU 70154): uma classe de resposta que ninguém olhou. `qa` ganhou fan-out
> (`code-reviewer`, `security-auditor`, `architecture-reviewer`) para multiplicar a
> perspectiva. Tan 2:58: cada correção vira check (`check-fanout-plan`,
> `check-fanout-orchestrator`, `check-alloc-specialists`, `check-fanout-bench`,
> `check-orchestrator-fanout`).

## 4. O ciclo de auditoria (o que o alvo conduz)

```
--branch → --impact → [plano] → --plan → --run → --visual-matrix → --laudo → --gate → --state
```

| Etapa | Garante | Não faz |
| :--- | :--- | :--- |
| `--branch` | a branch auditada é a que será entregue | atualizar a branch (exit 3 = pare) |
| `--impact` | cada área afetada é conhecida (base = sprint mais próxima) | provar que a área foi testada |
| `--plan` | todo CT cita requisito e o impacto está coberto | julgar se o caso é bom |
| `--run` | ninguém reexecuta até "passar" (3/rodada, isolado por CT) | escolher o critério de sucesso |
| `--visual-matrix` | matriz de captura + inspeção declarada + **medição de pixel** | **ver** a imagem |
| `--laudo` | nenhum PASS sem artefato; formato do alvo | publicar no card |
| `--gate` | as dez famílias de pendência foram checadas | liberar merge |

### As três entradas que o laudo **não** inventa

O coração da honestidade do módulo — cada uma existe porque um laudo real (ou a
revisão deste código) mostrou o risco de presumir:

| Arquivo | Se faltar | Por que assim |
| :--- | :--- | :--- |
| `resultado-ct.json` | CT = `⏭️ INCONCLUSIVO` | antes, `pass` era inferido por **citar o id no texto** |
| `achados.json` + medição | "Problemas" só com o que foi medido | o array de achados existia e **nunca era preenchido** |
| `card.json` | cobertura não conferida (com ele, AC sem CT = pendência) | o card é a fonte, não o plano |


## 5. Componentes

| Módulo | Papel | Camada |
| :--- | :--- | :--- |
| `context/GraphQuery` + `GraphContext` | subgrafo focado antes de ler arquivo (~300 tokens vs ~1.600) | 1 |
| `context/KnowledgeRouter` + `KnowledgeBuilder` | mapa direcional do alvo (fluxos/arquivos-âncora) gerado do grafo a 0 crédito | 1 |
| `context/UmbrellaSync` (`ai ops umbrella sync\|check`) | guarda-chuva cross-tool: a mesma regra do harness nos arquivos de regra de cada provedor declarado no contrato — genérico, nada fixo no código | 1 |
| `context/LocalContextLoader` | contrato `.harness/context.json` — o repositório é o sistema de registro | 1 |
| `memory/LessonStore` + `LessonRetriever` | memória episódica e semântica, com teto por prompt | 1 |
| `memory/LessonPromoter` | lição → artefato executável (`promote`) | 1 |
| `memory/LessonImprover` | lição repetida **sem** prevenção → sugestão de check (`improve`) | 1 |
| `memory/KnownBaseline` | condição conhecida da base: o que já falha e NÃO se revalida (com prova e prazo) | 0 |
| `memory/AutoBaseline` | assinatura da saída + head×base → grava o KB só do pré-existente (0 crédito) | 0 |
| `memory/MemoryDebrief` | camada inferencial: modelo barato do projeto propõe candidatos em `pending/` (só aprova humano) | custo |
| `memory/SessionAuto` | memória automática por sessão (hook `Stop`): achado com causa/bug fechado → lição; idempotente por hash dos artefatos | 0 |
| `context/ProseAuditor` + `audit/ProseGate` | prosa → lint; dívida medida no laudo | 1 |
| `context/AgentAllocator` | agente + modelo por etapa, **com trava de qualidade** | custo |
| `spec/KiroSpec` + `DemandContext` | spec do Kiro e tipo de demanda do ADO | 1 |
| `engine/QALoop` + `E2ERunner` | verificação executada, não opinada | 2 |
| `spec/HumanApproval` | gate humano (TTY); agente e CI recusados | guardrail |

| `agents/runtimes` (`InProcessRuntime`, `IsolatedRuntime`, `CliAgentRuntime`) | runtimes de agente; o `cli-agent` executa o **CLI que o alvo declara** em `agents.cli` (genérico — `--runner cli`) | 2 |

## 5. Monitoramento (o escritório 3D e a API/SSE)

O monitoramento tem **duas saídas** sobre o mesmo `AgentEvent` (v1, em `~/.harness/logs/events.jsonl`):
o **escritório 3D** (`agent-office-3d`, 4317) e a **API/SSE do harness** (3000: `/api/now`,
`/api/timeline`, `/api/events`, `/api/projects`, `/api/traces`, `/events`). Sobem juntos com
`ai ops dashboard`. Detalhes, comandos, endpoints e variáveis: [`monitoramento-e-office.md`](monitoramento-e-office.md).

| Peça | Papel |
| :--- | :--- |
| `src/monitor/OfficeBridge.ts` | `AgentEvent` → payload do office; `sendOfficeEvent` (fire-and-forget); segmento `harness`/`claude-code` |
| `src/monitor/OfficeHarness.ts` | payload do adapter `harness` (`agent_name`=etapa, `agent_role`=persona, `model`, `detail`) |
| `src/monitor/OfficeMeta.ts` | meta-agente (`flow@`) e alerta de política (`alerta:*`) |
| `src/monitor/OfficeWatchdog.ts` / `SubagentPending.ts` | fecha sessão inativa / subagente pendente (`session_end` / `done`) |
| `src/monitor/OfficeState.ts` | `ai ops office state`: tabela do `/api/state` + fidelidade |
| `src/monitor/OfficeService.ts` | sobe o serviço do office (`harness-server.mjs`, fallback `server.mjs`) |
| `src/monitor/MonitorView.ts` + `DemandGate.ts` | painel "Agora", timeline e portão (G1/G2) da demanda |

## 5. Custo por etapa (o que faz "otimizar" ser medível)

O harness declara **onde** economizar (`agents.byStage`) e **quanto custa** cada
modelo (`agents.credits`, lido de `kiro-cli chat --list-models`). Sem isso,
"reduzir custo" é opinião.

| Peça | Papel |
| :--- | :--- |
| `agents.byStage` | etapa → agente, modelo, tier e **effort** |
| `agents.mcpServers` / `agents.mcpServersByStage` | servidores do `mcp.json` do Kiro liberados como `@servidor` em `tools` do orquestrador e dos agentes de etapa. `includeMcpJson` só **carrega** os servidores; o Kiro entrega ao agente apenas o que está em `tools`. Ausente = nenhum MCP (padrão). `mcpServersByStage.<etapa>: []` tira o MCP daquela etapa (economiza prompt) |
| `agents.credits` | multiplicador de crédito por modelo (`qwen3-coder-next: 0.05`) |
| `AgentAllocator` | aplica a tabela com as travas (julgamento nunca `fast`; lição incompleta bloqueia `fast` no `code`) |
| `resolveStageModel` / `resolveStageEffort` | lê a tabela **antes** de `models`/default — a ordem que faltava |
| `CostReport` (`ai ops cost`) | custo esperado da configuração + o real medido por etapa |
| `KiroUsage` (`ai ops cost --kiro`) | **custo REAL** do Kiro (`metering_usage` em `~/.kiro/sessions`), por etapa, persona, subpasta, dia e **demanda** (id do título da sessão); `--demanda <id>` filtra uma demanda |
| `KiroAgentSync` (`ai ops kiro sync-agents\|check-agents`) | materializa e valida os agentes de etapa — nenhum em `auto` (onde o chat gastava 87% do crédito real) |

**A regra de ouro**, declarada pelo mantenedor: etapa que **analisa e valida o
código atual para criar a spec** usa o modelo mais inteligente; etapa de
**implementação** usa o mais barato. A trava garante que barato nunca vaza para
etapa de julgamento.

## 6. O pacote como documento vivo

`--auditar` registra cada rodada em `.harness/audit/<ID>/rodadas.json` e o
pacote reflete o acumulado:

| Arquivo | O que conta |
| :--- | :--- |
| `laudo-rodada-<N>.md` | uma por rodada, nunca sobrescrita |
| `pendencias.md` | lista viva: aberta agora, ~~fechada~~ com a rodada em que fechou |
| `reauditoria.md` | histórico + o que **abriu** depois de uma correção (regressão) |
| `LEIA-ME.md` | `Completude: x/y fechadas · n abertas · rodada N` |

`100%` só com portão sem pendência **e** decisão `approved`.
`approved_with_restrictions` é resultado real, mas não é completo.

## 6. A auditoria em um lugar só (ADR 0003)

`qa-harness/auditorias/<ID>/` é **fonte e entregável**: nada é copiado, nada
envelhece.

```
qa-harness/auditorias/<ID>/
├── plano-testes.md · impacto.md · laudo.md · resumo-card.md
├── resultado-ct.json · achados.json · rodadas.json · execucoes.log
├── evidencias/          capturas + inspecao.md
└── pacote/              LEIA-ME.md · evidencias-<ID>.html · prints/ · documentos/
```

Antes eram duas pastas (`.harness/audit/<ID>/` + `qa-harness/pacotes/<ID>/`) e
elas divergiram: a fonte tinha 8 prints, o pacote 3. `--migrar-auditoria`
centraliza, conferindo a contagem de arquivos e preservando o legado com
`MIGRADO.md` até `--limpar-legado`.

## Auditoria (`src/audit/`) — 23 motores, cada um contra um defeito medido

| Módulo | Defeito que resolve |
| :--- | :--- |
| `AuditContract` | campo desconhecido em `audit` era **ignorado em silêncio** |
| `SprintResolver` | branch nascida de sprint antiga (laudo condicionado ao push) |
| `ImpactAnalyzer` | **537 falsos positivos** por homônimo (`execute`, `findAll`) |
| `TestPlanParser` | CT sem requisito; tabela errada lida; tabela de 2 colunas descartada |
| `PathCoverage` | plano **só-feliz** aprovado: o defeito do cliente mora no caminho triste (ADR 0001) |
| `ResponseCoverage` | plano só cobriu a resposta **base**: o rework 72439 (HU 70154) achou 5 classes de resposta que nenhum CT tocou (partição de equivalência / valor limite / combinação) |
| `FanOutPlan` | o `--dry-run`/`alloc` não mostrava o fan-out (quais agentes, paralelo/sequencial, modelo): `buildFanOutPlan` + `renderFanOutLine` |
| `CaseVerdicts` | veredito do CT montado em duas passagens descartava a nota do executor (cobertura indireta) e gerava "dívida" falso: agora é passagem única |
| `QaPackage` | pacote de QA montado **à mão** por HU (`documentos/`, `prints/`, HTML) — agora derivado, 0 crédito | O portão cobra o pacote presente e em dia (`audit.package.required`, HU 70691) |
| `WeakenedBar` | o diff **desligava o que reprova** (`it.skip`, `eslint-disable`, teste apagado, threshold, CT sumido do plano) e o portão não via: família `weakened` |
| `AuditVerdict` (concordância) | o mesmo `unverifiedBlocksApproval` lido de três jeitos: laudo `approved_with_restrictions` e `--autonomous` REPROVADA na HU 70691. Leitura única + família `verdict` |
| `AuditFanOut` (revisão no portão) | relatório dos especialistas que **o portão não lia** (e um gerado por agente substituto em silêncio): bloco `achados` em JSON + família `review` |
| `AuditGate` (`GATE_FIX`) | pendência sem "como corrigir": toda família tem correção (`Record<GateKind, …>`, não compila sem ela) |
| `RepoResolver` | auditoria escolhendo repo **em ordem alfabética** (o repo de infra vinha primeiro) e concluindo "não implementado" com o código no repo da demanda |
| `PackageRounds` | pacote que contava **só a última rodada**: correção escondia o passado e regressão passava invisível |
| `LaudoPath` | **dois laudos** para a mesma demanda, em pastas diferentes, com vereditos distintos |
| `AuditReadme` | auditoria que só quem a escreveu entendia: sem guia de "o que era, o que foi feito, como testar" |
| `CardFields` | campos de QA do card (`Steps`, `PreRequisitos`, `Evidências`) preenchidos à mão, sem anexar as evidências |
| `RunBudget` | orçamento esgotado deixou **6 casos INCONCLUSIVO** |
| `verify/DiffSource` | diff só por nome de arquivo e só do que tem commit: a demanda em stage ficava invisível; base escolhida pela mais próxima (cascata épico → feature → HU) |
| `verify/DocLinks` | regra citando caminho ou agente **que não existe mais** (link `.kiro/skills` quebrado, agentes apagados): `ai verify docs` e antes do `ai verify ready` |
| `verify/FastCheck` | defeito barato só aparecia na auditoria: check rápido do diff ao fim do `ai build code`, sem reprovar erro antigo da base |
| `EvidenceMatrix` | captura sem par claro/escuro, sem 1366, não inspecionada |
| `PngReader` + `PixelInspector` | captura trocada, tema não aplicado, região clara no escuro — **medido sem ver** |
| `CaseResults` | `pass` inferido por **citar o id no texto** (o defeito mais grave) |
| `FindingsFile` | `const achados = []` nunca preenchido → "nenhum achado" sempre |
| `CardCoverage` | **10 ACs do card, 6 no plano** → 4 desapareciam em silêncio |
| `ManualSections` | `--laudo` apagava as seções manuais (Limitações, Massa e rollback, Decisões) e o laudo antigo perpetuava dispensas; com `secoes/*.md` a fonte é o arquivo (Improvement 73700) |
| `FindingClassifier` | `INCONCLUSIVO` convivendo com P0 |
| `StateStore` | contexto perdido entre sessões; migração sobrescrevia decisão |
| `AuditGate` | laudo que fecha sem portão (10 famílias de pendência) |
| `AuditLaudo` | laudo na prosa do harness, não do alvo; seções faltando |
| `GuardExpectations` | agente que se autoriza (`push --force` liberado por "autorizo push") |
| `StateDecision` | `--state` gravava `pendente · 0/0 capturas` como **constante**, num laudo `changes_required` com 35 capturas (Improvement 61321): a decisão passa a ser derivada de `resultado-ct.json` + laudo |
| `ImpactCoverage` | mapa de impacto que **omite** arquivo do diff e **inventa** arquivo que a demanda não toca — medido no 61321, nas duas direções |
| `AdjacentCoverage` | estado compartilhado (store) e nome duplicado sem CT de fluxo vizinho: a demanda altera o que outra tela consome e ninguém testa |
| `EvidenceConsistency` | `resultado-ct.json` contradizendo a pasta de evidências: CT inconclusivo com captura, arquivo citado inexistente, caminho fora da auditoria (medido na reauditoria do 61321) |
| `AuditVerdict` | veredito de 3 estados (APROVADA/REPROVADA/PENDENTE) com 4 taxas separadas — nunca "100% verde com falha" |
| `AuditAutonomy` | próxima ação da auditoria derivada de artefato (impact/plan/run/retest/laudo/gate/publish/done) + tetos (rodada/orçamento) |
| `BugLedger` | ciclo do bug: aberto → correção → reteste; só fecha com EVIDÊNCIA de reteste |
| `AzureCards` | publica no card via MCP de forma idempotente e só com autorização — campos, comentário e anexos |
| `AuditAutonomous` | agrega os artefatos → veredito + próxima ação + bugs (o cérebro do `--autonomous`) |
| `AuditFanOut` | fan-out da auditoria (`--agentes`): 4 especialistas no modelo de cada persona, falha isolada por especialista, `<persona>.md` + janela de custo |
| `CtRunner` | executa um CT com o comando que o ALVO declara (`audit.ctTests` / `testCommands` / `repos.<repo>.test`); sem declaração → inconclusivo |
| `AutoBaselineAudit` | passo 2.1 do `ai verify audit`: compara a saída do head com a da base e grava o KB do que **já falha na base** (0 crédito); o que só falha no head NÃO grava |
| `AuthorizationFile` | a autorização vem do USUÁRIO (arquivo que o hook grava da frase), não do agente; `--authorized` só vale em TTY humano |
## 6. Definição de pronto (executável, não em prosa)

```bash
npm run check              # a suíte: 134 linhas `tudo ok` · EXIT 0
npm run validate:expansion # carga de propósito da expansão (fases 2–6 + transversais)
npm run check:mutation     # a tese: 8 mutações num workspace real (8/8 reprovam)
```

Os checks de auditoria rodam contra **fixtures reais** (plano de 25 CTs, laudo
de auditoria, 21 capturas) e cada um tem **mutação negativa**. Portão que só
sabe dizer "ok" é decoração.

## 7. Trava de qualidade

Economia de crédito só vale onde a verificação sustenta:

- etapa de **julgamento** (`spec`, `plan`, `review`, `rework`, `ship`,
  `constraints`, `design`) **nunca** desce para `fast`;
- enquanto houver lição `incompleta` (sem prevenção), `code` **não** usa o
  modelo mais barato;
- o ciclo de auditoria inteiro é **0 crédito** — o modelo entra só na revisão de
  código (personas) e na inspeção visual das imagens.

> "If your inner coding loop produces slop, then automating that loop just
> produces more slop, and you need to throw more and more and more tokens at the
> problem." — Tan, 15:32

## 8. Orientação dos agentes (fonte única, portão)

Todo agente/subagente — chat (Kiro, Cline), umbrella, plano interno e fluxo
`ai run` — recebe a mesma **orientação de afunilamento**: antes de ler arquivo,
`ai ops knowledge show` → `graphify query` → `repo_map` → `tools_search`; ler só
dentro da worktree/escopo; prova com saída real; não editar AGENTS/steering/
context; não commitar sem pedido.

A orientação vive em **um Módulo** (`src/context/AgentOrientation.ts`) e nenhum
montador de prompt pode duplicar o texto — regra verificada por
`check-agent-orientation` (com mutação negativa). O texto fala das **capacidades
do harness**, não de provedor: o nome de ferramenta próprio do provedor vem da
tabela (`PROVIDER_HOOKS.delegationTools`).

## 8. Genericidade

Nenhum nome de modelo, framework, container ou produto vive no `src/` —
`check-genericity` reprova. O que muda por alvo é o contrato. Um fallback
apontando para a máquina de quem escreveu o harness seria falha de
genericidade: em outra máquina o prompt sairia sem persona e sem regra, em
silêncio. Por isso a resolução de templates falha de forma explícita.

## 9. Guardrails

- Aprovação de spec e plano é humana (TTY). `HARNESS_AGENT`, `CLINE_*` e `CI`
  são recusados de propósito.
- O agente não edita `AGENTS.md`, `.clinerules/**` nem o próprio contrato para
  fazer gate passar. **Regra que o agente edita não é regra.**
- Autorização de commit/push só vale pela frase do **usuário**, com escopo e
  prazo. Mesmo autorizado, `push --force` e `cat .env` continuam bloqueados:
  autorização libera capacidade, não remove limite de dano.
- `promote` e `--to-repo` geram artefato; nada é aplicado sem `--emit`.

## 10. Referências

- **Lauren Tan**, *All Code Is Slop (Except Mine)* — AI Engineer CODE, 11/nov/2026
  - **2:02** pirâmide da confiança (código > runtime > prosa)
  - **2:58** "correção vira check determinístico, não linha no AGENTS.md"
  - **15:32** slop no loop interno se multiplica com automação
  - **pitfall #13** "compilar só prova que compila; exija evidência real"
- OpenAI, *Harness engineering* — "repository knowledge is the system of record".
- Anthropic, *Building effective agents* — ACI, poka-yoke, padrões simples.
- Anthropic, *Effective context engineering* — contexto como recurso finito.
- Shinn et al., *Reflexion*; Zhao et al., *ExpeL* — memória episódica e por recorrência.
- Google SRE, cap. 15 — postmortem exige action item verificável.
