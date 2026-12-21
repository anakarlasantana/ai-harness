---
id: MON-008
titulo: Monitor interativo — o que o harness está fazendo agora
tipo: Improvement
persona: Desenvolvedor que usa o harness pelo chat de qualquer provedor com hook (Kiro, Cline, Claude Code)
prioridade: ALTA
origem: validação do monitor e do escritório 3D em 21/12/2026 (sessão real do Kiro no IN não
  apareceu; tela mostrava só simulação e teste)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: t-ana.santana@cni.com.br
aprovado_em: 2026-12-21T19:05:31.864Z
aprovado_sha: 61fb7de32139ae0027c0607c2fb414532c62f922022eadcc176d854f84228686
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação)"
aprovado_terminal: "true"
aprovado_origem: git-config
---

## História

Como desenvolvedor que trabalha pelo chat, quero abrir o monitor e ver, sem ler
arquivo nem log, **o que o harness está fazendo agora**: qual demanda, qual
etapa, qual agente e modelo, o que ele acabou de executar e quanto custou. Assim
consigo acompanhar a entrega, intervir quando travar e confiar que a tela mostra
trabalho real, e não simulação.

## Contexto (medido em 21/12/2026)

Os números abaixo são do workspace onde o defeito apareceu. Servem de evidência,
não de escopo: a solução vale para qualquer repositório e provedor (RN-9).

- O log central `~/.harness/logs/events.jsonl` tem 961 eventos. São 674 do
  chat do Cline (`affiliate-automation`, reais), 270 de simulação
  (`HU-SIM-CENTRAL`, `model=fake-model`), 6 de teste (`flow@AUD-Y` em
  `/tmp/harness-autonomy-*`) e 11 dos testes manuais do hook no `IN`. Nenhum
  evento vem de uma etapa real (`ai spec|plan|build`) com modelo real; o HUD
  mostra `Crédito 0.00`.
- Sessão real do Kiro no `IN` (`~/.kiro/sessions/cli/0de61f9c…`, agente
  `kiro_default`) não gerou nenhum evento. Causa: o Kiro CLI só lê hooks no campo
  `hooks` do JSON de um agente; `ai ops umbrella sync` grava em
  `.kiro/hooks/*.json`, que o Kiro CLI não lê, e o `kiro_default` é um agente
  embutido, que não aceita hooks. O `umbrella check` aprova porque só confere
  se o arquivo existe. Os hooks `guard`, `memoria-sessao` e `fechamento` do
  `IN` têm o mesmo defeito (último registro do `guard.log`: 08/12).
- O `harness-orchestrator` delega as etapas com `subagent` do Kiro. Esse
  caminho não emite evento e não passa pelos gates do CLI. Só o `ai build …`
  emite evento por etapa.
- `scripts/check-autonomy.mjs` não define `HARNESS_HOME`: cada `npm run check`
  (inclusive o hook de pré-commit) grava um `flow@AUD-Y` no log central real.
  O painel "Fluxo da feature" mostrava `AUD-Y`.
- O `AgentEvent` não diz de onde veio (real, simulação ou teste). O filtro de
  projeto lista pastas de `/tmp` e começa em "todos".
- O rótulo de cada sala fica flutuando na parede do fundo; em perspectiva ele
  cai sobre a sala de trás ("QA" parece estar dentro de SPEC).

## Escopo

Esta spec cobre a **apresentação**: painéis, filtros, detalhe e salas do
escritório 3D e da visão técnica. Depende da MON-007, que garante o campo
`source` e os eventos reais de sessão e de delegação de etapas, em qualquer
provedor com hook.

## Regras de negócio

- RN-1: o monitor continua 0 crédito e só lê. Nada nele chama modelo nem altera
  `RunResult`, `executionTrace` ou o custo.
- RN-2: todo `AgentEvent` tem `source` ∈ `real | simulated | test`. Provider
  fake, `simulate-*.mjs`, botão `Demo` e checks gravam `simulated` ou `test`.
  Evento antigo sem `source` é classificado na leitura (`fake-model`,
  `HU-SIM-*`, `cwd` dentro do diretório temporário do sistema ⇒ não real); o
  log não é reescrito nem apagado.
- RN-3: nenhum check do `npm run check` escreve fora de um `HARNESS_HOME`
  temporário. Emitir no log central durante um check é falha do check.
- RN-4: o hook de sessão é gravado **onde cada provedor de fato lê**, por um
  adaptador por provedor numa tabela declarativa do `src/` (provedor → arquivo
  e formato que ele lê → eventos que suporta). No Kiro CLI isso é o campo
  `hooks` do JSON do agente, e não `.kiro/hooks/*.json`; no Cline,
  `.clinerules/hooks/<Evento>`; no Claude Code, `.claude/settings.json`.
  Provedor novo entra como linha da tabela, sem `if` espalhado. Hooks próprios
  do alvo (por exemplo um guard de `PreToolUse`) entram no mesmo destino, sem
  mudar a política deles.
- RN-5: quando o provedor só aplica hooks a um agente nomeado (caso do Kiro,
  cujo agente embutido não aceita hooks), o agente padrão vem do contrato do
  alvo (`umbrella.defaultAgent` no `.harness/context.json`), e o harness grava a
  configuração de agente padrão no formato daquele provedor.
- RN-6: delegação de etapa é visível em qualquer provedor que tenha subagente
  (o `subagent` do Kiro, a ferramenta `Task` do Claude Code e equivalentes): o
  hook de ferramenta reconhece a delegação pela tabela de RN-4 e grava início e
  fim com `squad` = etapa, `persona` = agente, `model` e `parentId` = sessão
  que delegou. Provedor sem subagente nem hook continua visível pelo `ai …`
  (o `Orchestrator` já emite). Gate humano (aprovar spec ou plano) aparece como
  passo próprio, com quem aprovou.
- RN-7: custo exibido só vem de medição do provedor (sessões do Kiro, `usage`
  devolvido pelas APIs OpenAI-compatíveis e Anthropic); sem medição, a tela diz
  "sem medição", nunca estimativa.
- RN-9: genérico por construção. O `src/` não conhece nome de repositório,
  produto nem caminho de máquina; quais provedores, agente padrão e hooks do
  alvo vivem no `.harness/context.json` do alvo. Os checks rodam sobre um
  workspace de fixture com nome neutro e com pelo menos dois provedores, e o
  `check:genericity` cobre os arquivos novos.
- RN-8: acessibilidade da MON-001 continua valendo (`prefers-reduced-motion`,
  `aria`, contraste), e toda informação do 3D existe também na visão técnica.

## Critérios de aceite

- **CA-1** — When o monitor abre, the UI shall mostrar só eventos `source=real` e esconder projetos do diretório temporário; ao ligar "mostrar simulação", the UI shall marcar cada agente simulado com o selo "simulação".
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-2** — When há agente real ativo, the UI shall mostrar no painel "Agora", sem clique, projeto, provedor, demanda, etapa, agente, modelo, fase, última ferramenta e tempo decorrido.
  prova: `unit:scripts/check-monitor-ui.mjs`
- **CA-3** — When o usuário clica num agente (3D ou visão técnica), the UI shall abrir o detalhe com a linha do tempo da demanda (etapas, gates humanos com quem aprovou, eventos da etapa) e o custo medido ou "sem medição".
  prova: `unit:scripts/check-monitor-ui.mjs`
- **CA-4** — If não há evento real na janela escolhida, then the UI shall mostrar o estado vazio "nenhum trabalho real em andamento" com o comando para começar, e nenhum avatar.
  prova: `unit:scripts/check-monitor-ui.mjs`
- **CA-5** — If uma etapa falha, then the UI shall mostrar `phase=error`, o motivo e a etapa no painel "Agora" e no detalhe.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-6** — When o usuário passa o mouse ou clica numa sala, the UI shall destacar o piso dessa sala e o rótulo dela, e o rótulo shall ficar sobre o piso da própria sala.
  prova: `unit:scripts/check-monitor-ui.mjs`
- **CA-7** — When os checks atuais rodam, the system shall manter `GET /events` (SSE), o fallback de polling, `prefers-reduced-motion` e `npm run check` verdes.
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- Captura de eventos, hooks por provedor e isolamento dos checks (MON-007).

- Controlar o agente pela tela (pausar, aprovar, mandar mensagem). O monitor só
  lê; aprovação continua no terminal (TTY).
- Hook de sessão para provedores sem esse mecanismo (hoje Cursor, Copilot e
  Codex): neles a captura fica no `ai …` e a regra em texto.
- Reescrever o escritório 3D ou trocar Three.js; o ajuste é de dados, painéis e
  rótulos.
- Banco de dados, WebSocket, OpenTelemetry ou publicação fora de `127.0.0.1`.
- Apagar o histórico do log central.

## Histórico

- 2026-12-21: spec criada a partir da validação do monitor (sessão real do Kiro
  no `IN` sem evento; tela só com simulação e teste).
- 2026-12-21T19:05:31.864Z — aprovado por Ana Karla Santana <t-ana.santana@cni.com.br> (Notebook, origem git-config); sha 61fb7de32139; avisos aceitos: 7
