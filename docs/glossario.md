# Glossário e superfície do CLI

Fonte única dos nomes do `ai-harness`. **Código e comandos em inglês; documentação
em pt-BR.** `npm run check:cli` compara esta tabela com `ai --help` e reprova
divergência (comando visível que não está aqui, ou marcado `implementado` e
ausente do CLI).

## Termos

| Termo | Significado único (não use como sinônimo de outro) |
| :--- | :--- |
| **spec** | conjunto `requisito + desenho + tarefas` de **uma** feature, em `spec/<ID>-<slug>/` |
| **requisito** | o “quê” — história, regras e critérios de aceite (`CA-n`) |
| **CA** | critério de aceite verificável; declara `prova:` (unit, api, jornada@passo) |
| **tarefa** | unidade de execução do plano: escopo de arquivos, fronteira (produto/teste), CA que cobre, wave |
| **plan** | o conjunto de tarefas de uma spec (não confundir com “plano de resposta do modelo”) |
| **jornada** | caminho de um ator na aplicação; um spec de navegador (`e2e/jornadas/*.spec.ts`) |
| **run** | uma execução registrada de verificação (prontidão ou jornada) em `.harness/tasks/*.json` |
| **verificação** | ato de executar comandos declarados e produzir veredito (sem opinião de modelo) |
| **papel (role)** | quem o modelo encarna numa etapa (`planejador`, `developer`, `test-runner`) |
| **etapa (stage)** | passo do pipeline: `spec → plan → build → verify` |
| **gate** | transição que exige aprovação humana ou veredito de máquina |
| **rework (RW)** | achado registrado em `laudos/reworks/RW-*.md` — a pista de **defeito** |
| **alvo (target)** | repositório que o harness opera, com contrato em `.harness/` |

## Superfície

| Comando | O que faz | Efeito | Status |
| :--- | :--- | :--- | :--- |
| `ai spec list` | lista as specs do alvo (id, estado, CAs) | leitura | implementado |
| `ai spec new` | abre rascunho de spec; `--card <id>` anexa o briefing do card + lições + baseline (0 crédito, OFF-003) | `spec/<ID>/requisito.md` | implementado |
| `ai spec review` | laudo de lacunas do requisito (DoR estrutural; existência da prova fica para `ai verify proofs`) | relatório | implementado |
| `ai spec approve` | **pausa** e registra a aprovação (identidade + `criterios_sha`) | frontmatter | implementado |
| `ai spec approve --auto` | aprovação automática pelo gate de máquina (exige `autonomy.enabled: true` no alvo) | frontmatter | implementado |
| `ai spec draft` | rascunho pelo modelo com o fan-out da etapa `spec` (context-gatherer + risk-analyst + test-engineer), recebendo o contexto comum (briefing/mapa/grafo/lições/baseline) e gravando `## Abordagem` no requisito (OFF-003) | `requisito.md` | implementado |
| `ai spec reapprove` | reaprovação em lote (TTY): assina uma por uma as specs aprovadas (H14, Ed25519) | `~/.harness/approvals/<target>/` | implementado |
| `ai plan create` | gera `desenho.md` + `tarefas.md` (waves) | artefatos | implementado |
| `ai plan approve` | aprova o plano (só quando há risco) | frontmatter | implementado |
| `ai plan approve --auto` | aprovação automática pelo gate de máquina (exige `autonomy.enabled: true` no alvo) | frontmatter | implementado |
| `ai plan draft` | rascunho do desenho pelo modelo (opcional); usa a `## Abordagem` do requisito e o fan-out do `plan` (inclui `estimation-analyst`) | `desenho.md` | implementado |
| `ai plan verify` | laudo do plano (órfão, fronteira, wave) | relatório | implementado |
| `ai plan list` | lista tarefas e waves | leitura | implementado |
| `ai build code` | implementa (developer + TDD); `--demand <tipo>` usa `agents.byDemand` | código | implementado |
| `ai build code --auto` | com `--spec`: aprova a spec pelo gate de máquina se `autonomy.enabled` (sem pausa humana) | frontmatter + código | implementado |
| `ai build code` (flag `--runner cline`) | delega a etapa que escreve (`code`/`simplify`) ao CLI do alvo: `--runner cline` = Cline CLI; `--runner cli` = o CLI declarado em `agents.cli` do contrato (genérico); `review`/`ship` ficam no provider do harness | código (worktree/Cli) | implementado |
| `ai build review` | revisão em 5 eixos | relatório | implementado |
| `ai build simplify` | simplifica sem mudar comportamento | código | implementado |
| `ai build ship` | checklist de pré-lançamento | relatório | implementado |
| `ai build constraints` | define a barra de qualidade | relatório | implementado |
| `ai build webperf` | auditoria de performance | relatório | implementado |
| `ai build debug` | debug guiado por root-cause | relatório | implementado |
| `ai build design` | analisa protótipo → spec de UI | relatório | implementado |
| `ai build design-review` | fidelidade implementação × protótipo | relatório | implementado |
| `ai build design-code` | implementa UI fiel ao design | código | implementado |
| `ai verify ready` | roda o “definition of done” declarado | veredito | implementado |
| `ai verify e2e` | roda as jornadas declaradas (+ digest) | `testRuns[]` | implementado |
| `ai verify api` | persona de API (L1) | veredito | implementado |
| `ai verify docs` | regra que cita caminho ou agente inexistente (`verification.docLinks`, 0 crédito) | lista de referências quebradas | implementado |
| `ai verify audit` | auditoria da demanda: testes × base, lint e tipos no diff, base da branch, sondas | laudo | implementado |
| `ai verify audit --impact` | mapa de impacto: diff → símbolo (call-site) → controller → rota → tela; ruído agrupado | `qa-harness/auditorias/<ID>/impacto.md` | implementado |
| `ai verify audit --plan` | valida o plano de testes: CT sem requisito, matriz vazia, impacto não citado | relatório | implementado |
| `ai verify audit --migrar-auditoria` | centraliza a auditoria da demanda em `qa-harness/auditorias/<ID>/` (fonte + pacote) | auditoria migrada | implementado |
| `ai verify audit --branch` | branch × sprint (exit 3 = desatualizada, não audite) | relatório | implementado |
| `ai verify audit --run` | executa os specs com orçamento por rodada (`--reauditoria "<motivo>"` abre nova) | `execucoes.log` | implementado |
| `ai verify audit --visual-matrix` | matriz de evidência: claro/escuro por CT de UI, largura menor, inspeção declarada | relatório | implementado |
| `ai verify audit --laudo` | laudo consolidado no formato do alvo + resumo para o card | `laudo.md` | implementado |
| `ai verify audit --gate` | portão: impacto, resultado, inspeção, tema/largura, execução, seções (exit 1 = pendente) | veredito | implementado |
| `ai verify audit <ID> --autonomous` | ciclo autônomo: veredito de 3 estados (APROVADA/REPROVADA/PENDENTE) com 4 taxas, próxima ação, ledger de bugs (com fila e `--retest <bugId>`) e estado da autonomia — exit 0 só em APROVADA | leitura | implementado |
| `ai verify audit --state` | grava o estado da demanda em `.harness/state/<ID>.md` | estado | implementado |
| `ai verify audit --agentes` | fan-out multi-perspectiva da auditoria: 4 especialistas (code-reviewer, security-auditor, architecture-reviewer, test-engineer) no modelo de cada um, grava `<persona>.md` em `qa-harness/laudos/<ID>-agentes-<data>/` | relatório | implementado |
| `ai verify audit --migrate-state <origem>` | importa estado legado para o `.harness` (nunca sobrescreve) | estado | implementado |
| `ai verify audit --expectations <cmd...>` | julga um comando contra as expectativas do alvo (usado pelo hook) | exit 2 = bloqueado | implementado |
| `ai verify proofs` | confere se cada `CA` tem prova resolvida (pós-aprovação: arquivo/jornada existe) | `rastreio.json` | implementado |
| `ai fix <rwId>` | conduz um rework: fronteira, branch, dossiê | registro | implementado |
| `ai fix <rwId> --verificar` | gates + veredito no registro | registro | implementado |
| `ai fix --task <id> --feedback` | correção guiada por histórico (ex-`rework`) | código | planejado (fase E) |
| `ai run start` | cria o grafo do plano aprovado (`tarefas.md`/`tasks.md`), a branch de integração e a triagem (`--supervisor auto|off`, `--parallel <n>`) | `.harness` → `<HARNESS_HOME>/runs/` | implementado |
| `ai run status` | mostra o estado das tarefas do run | leitura | implementado |
| `ai run step` | executa as tarefas `ready` via TaskRunner (`maxParallel` do `run.json`); `--runner cline` delega ao Cline CLI no worktree; `--runner cli` executa o CLI declarado em `agents.cli` | `<HARNESS_HOME>/runs/` | implementado |
| `ai run resume` | retoma um run interrompido (done não reexecuta) | `<HARNESS_HOME>/runs/` | implementado |
| `ai run cancel` | cancela a tarefa (ou todas as running) | `<HARNESS_HOME>/runs/` | implementado |
| `ai run rollback` | reverte a tarefa (rolled_back) | `<HARNESS_HOME>/runs/` | implementado |
| `ai ops doctor` | configuração efetiva (endpoint/modelo) | relatório | implementado |
| `ai ops models` | modelos que o endpoint expõe | relatório | implementado |
| `ai ops index` | mapa do repositório | `.harness/context/repo-map.md` | implementado |
| `ai ops dashboard` | sobe o agent-office-3d (4317) e a API/SSE do harness (3000); `/` redireciona para o office (`--no-office` desliga) | servidor HTTP | implementado |
| `ai ops office state` | mostra o que o escritório 3D está exibindo por agente (`name · role · model · state · tool · task · tools · err`) e reprova fidelidade quebrada (exit 1) | relatório | implementado |
| `ai ops chat-sandbox` | lança o provedor do chat dentro do sandbox (perfil `agent-cli`; `HARNESS_SANDBOX=1`); falha fechada sem bwrap | processo | implementado |
| `ai ops lessons list` | lista a memória de erros (estado, ocorrências, prevenção) | leitura | implementado |
| `ai ops lessons capture` | registra uma lição a partir de um achado | `.harness/memory/` | implementado |
| `ai ops lessons promote <id>` | sugere o diff que vira a lição em regra | relatório | implementado |
| `ai ops lessons audit` | aponta lições incompletas e candidatas a promoção | relatório | implementado |
| `ai ops lessons improve` | fila de melhoria: lição repetida sem prevenção vira **sugestão de check** (`--strict` = gate) | relatório | implementado |
| `ai ops lessons relevant <objetivo>` | mostra o bloco que seria injetado no prompt | leitura | implementado |
| `ai ops baseline list` | lista as condições conhecidas da base (ativa/expirada) | leitura | implementado |
| `ai ops baseline add` | registra uma condição pré-existente (exige `prova` e `expira`) | `.harness/memory/baseline/` | implementado |
| `ai ops baseline check` | gate: reprova condição sem prova, sem prazo ou expirada (`--strict` = exit 1) | relatório | implementado |
| `ai ops baseline match <repo> <ferramenta>` | casa a saída de um comando (stdin) com o KB: o que é pré-existente | leitura | implementado |
| `ai ops baseline prompt <repo>` | mostra o bloco "NÃO revalidar" que iria ao prompt | leitura | implementado |
| `ai ops memory check` | gate: KB expirado/sem prova e lição incompleta repetida (`--strict` = exit 1) | relatório | implementado |
| `ai ops memory gc` | consolidação (0 crédito): aposenta KB expirado (`--apply` grava), aponta lição repetida | `.harness/memory/` | implementado |
| `ai ops memory debrief <id>` | modelo barato do projeto (etapa `debrief`) propõe candidatos de memória em `pending/` (nunca ativa) | `.harness/memory/pending/` | implementado |
| `ai ops memory pending` | lista os candidatos aguardando aprovação | leitura | implementado |
| `ai ops memory approve <id>` | promove um candidato de `pending/` para a memória ativa (lesson ou baseline) | `.harness/memory/` | implementado |
| `ai ops memory reject <id>` | descarta um candidato de `pending/` | — | implementado |
| `ai ops memory auto` | memória automática da sessão (hook `Stop`): grava sem aprovação o que há em artefato; idempotente por hash; `--inicio` = SessionStart | `.harness/memory/`, `.harness/state/memory-auto.json` | implementado |
| `ai ops knowledge build` | gera `.harness/knowledge/` a partir do grafo (0 crédito) | `.harness/knowledge/` | implementado |
| `ai ops knowledge show <objetivo>` | mostra o mapa direcional que seria injetado para um objetivo | leitura | implementado |
| `ai ops knowledge check` | valida o knowledge (ausente/vazio/link quebrado reprova) | relatório | implementado |
| `ai ops umbrella sync` | gera o bloco de regra do harness nos arquivos de cada provedor (Kiro, Cline, Cursor, Claude, Copilot…) | arquivos de regra | implementado |
| `ai ops umbrella check` | gate: com `.harness/` presente, provedor declarado sem o bloco reprova | relatório | implementado |
| `ai ops hook <evento>` | alvo dos hooks de sessão dos provedores (chamado por `.harness/hook.mjs`): normaliza o evento, grava no monitor (`squad=chat`) e garante o dashboard — 0 crédito; sem `.harness/` sai silencioso | `.harness/logs/events.jsonl` | implementado |
| `ai ops approval init` | gera a chave de aprovação (Ed25519) e o `allowed_signers` | `~/.harness/keys/approver`, `~/.harness/allowed_signers` | implementado |
| `ai ops approval grant` | assina um registro de aprovação (spec/plan/scope) | `~/.harness/approvals/<target>/` | implementado |
| `ai ops approval revoke` | revoga um registro de aprovação pelo nonce | `~/.harness/approvals/<target>/revoked.json` | implementado |
| `ai ops approval list` | lista os registros de aprovação assinados do alvo | leitura | implementado |
| `ai ops audit-prose` | mede a dívida de prosa: regras que deveriam ser lint | relatório | implementado |
| `ai ops alloc` | mostra a alocação de agente e modelo por etapa | relatório | implementado |
| `ai ops cost` | custo esperado da configuração e o custo real medido, por etapa | relatório | implementado |
| `ai ops cost --kiro` | custo REAL do Kiro (`metering_usage`): total, por etapa, persona, modelo, subpasta e dia | relatório | implementado |
| `ai verify audit --auditar --publicar-card` | publica os 3 campos de QA no card e anexa as evidências (exige autorização) | card atualizado | implementado |
| `ai ops kiro sync-agents` | gera os agentes do Kiro a partir do contrato | `~/.kiro/agents/` | implementado |
| `ai ops kiro check-agents` | valida os agentes do workspace: toda etapa tem agente e nenhum em `auto` (gate) | relatório | implementado |
| `ai ops kiro command` | imprime o kiro-cli com agente, modelo e effort da etapa | leitura | implementado |
| `ai ops cline sync-agents` | gera `.cline/agents/harness-<etapa>.yaml` (providerId de `clineProviderByStage`, modelId do `byStage`) e o bloco ORQUESTRADOR no `.clinerules` | `.cline/agents/`, `.clinerules/` | implementado |
| `ai ops cline check-agents` | gate: toda etapa tem YAML com provider/model e o bloco ORQUESTRADOR está no `.clinerules` | relatório | implementado |
| `ai ops cline orchestrator-prompt` | imprime o prompt do orquestrador (para `cline -s "$(…)"`) | leitura | implementado |
| `ai ops demand briefing` | monta o briefing de validação de uma demanda do ADO | relatório | implementado |
| `ai ops demand validate` | coleta evidência (diff, testes) e grava o laudo | `qa-harness/laudos/` | implementado |


## Nomes depreciados (ocultos, com aviso)

`plan`→`build code`? não: `plan` é etapa, não comando de build. Os antigos
continuam funcionando e avisam no stderr; saem na próxima versão maior:

| Antigo | Novo |
| :--- | :--- |
| `ai plan <id> <req>` | `ai spec new` + `ai plan create` (fase C/D) |
| `ai code <id> <instr>` | `ai build code` |
| `ai review` / `ship` / `simplify` / `constraints` / `webperf` / `debug` / `design*` | `ai build <mesmo nome>` |
| `ai qa <id>` | `ai verify ready` (loop com modelo entra como `--fix` na fase E) |
| `ai e2e` | `ai verify e2e` |
| `ai rework <id> <feedback>` | `ai fix --task <id> --feedback` (fase E) |
| `ai sync <id>` | sem equivalente ainda — continua oculto até decisão |
| `ai doctor` / `models` / `index` / `dashboard` | `ai ops <mesmo nome>` |
