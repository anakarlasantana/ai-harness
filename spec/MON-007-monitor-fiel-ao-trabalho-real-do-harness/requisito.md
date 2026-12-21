---
id: MON-007
titulo: Monitor fiel ao trabalho real do harness (captura)
tipo: Improvement
persona: Desenvolvedor que usa o harness pelo chat de qualquer provedor com hook (Kiro, Cline, Claude Code)
prioridade: ALTA
origem: validação do monitor e do escritório 3D em 21/12/2026 (sessão real do Kiro no IN não
  apareceu; tela mostrava só simulação e teste)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: t-ana.santana@cni.com.br
aprovado_em: 2026-12-21T19:05:27.312Z
aprovado_sha: acb7d9a387300f4c1a9d48158c260b13c1b590b4b599bd113779f6fce7ed6ce1
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação) | CA-9: prova será conferida em ai verify proofs (após a implementação)"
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

Esta spec cobre a **captura**: o que chega ao log central e com qual origem. A
apresentação na tela é a MON-008, que depende desta.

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

- **CA-1** — When uma sessão de um provedor com hook começa, recebe mensagem e termina num alvo com `.harness/`, the system shall gravar `session_start`, `user_prompt_submit` e `agent_end` com `source=real`, `provider` e `sessionId`.
  prova: `unit:scripts/check-hooks.mjs`
- **CA-2** — When `ai ops umbrella sync --emit` roda num alvo que declara Kiro, Cline e Claude Code, the system shall gravar cada hook no arquivo e no formato que aquele provedor lê.
  prova: `unit:scripts/check-hooks.mjs`
- **CA-3** — If um hook está num destino que o provedor não lê, ou o provedor exige agente nomeado e o agente padrão declarado não tem os hooks, then `ai ops umbrella check` shall reprovar com a correção a executar.
  prova: `unit:scripts/check-umbrella.mjs`
- **CA-4** — When um agente delega uma etapa a um subagente (Kiro `subagent` ou Claude Code `Task`), the system shall gravar início e fim da etapa com `squad`, `persona`, `model` e `parentId`.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-5** — When uma etapa roda por `ai …` com qualquer provider (kiro, openai ou claude), the system shall gravar os eventos da etapa com `source=real` e `provider`, e com provider fake gravar `source=simulated`.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-6** — When `npm run check` termina, the system shall deixar o log central do usuário com o mesmo número de linhas de antes.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-7** — When evento antigo sem `source` é lido, the system shall classificar `fake-model`, `HU-SIM-*` e `cwd` temporário como não real, sem reescrever o arquivo.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-8** — When o código desta spec é verificado, the system shall não conter nome de repositório, produto ou caminho de máquina no `src/`.
  prova: `unit:scripts/check-genericity.mjs`
- **CA-9** — When eventos reais são gravados, the system shall manter o SSE de `GET /events`, o fallback de polling e `npm run check` verdes.
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- Painéis, filtros e interação da tela (MON-008).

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
- 2026-12-21T19:05:27.312Z — aprovado por Ana Karla Santana <t-ana.santana@cni.com.br> (Notebook, origem git-config); sha acb7d9a38730; avisos aceitos: 9
