---
id: MON-009
titulo: Fluxo do chat por evidência e monitor de decisão
tipo: Improvement
persona: Desenvolvedor que conduz demandas pelo chat de um provedor com hook
prioridade: ALTA
origem: análise de 23/12/2026 (sessão com spec e código prontos aparecia só como chat, modelo auto)
estado: skeleton
---

## História

Como desenvolvedor que conduz a demanda pelo chat, quero que o monitor mostre a
demanda, a etapa e quem de fato executou, com a evidência de cada informação, e
que o harness avise quando o fluxo sair do combinado. Assim decido se intervenho
sem ler log e sem confiar em rótulo que ninguém provou.

## Contexto (medido em 23/12/2026)

Os números são evidência do defeito, não escopo: a solução vale para qualquer
repositório e provedor.

- Sessão com spec aprovada e código alterado: 563 eventos, todos do orquestrador,
  em `chat` e `auto`; nenhuma delegação e nenhuma transição de etapa.
- A aprovação da spec foi gravada na demanda; os eventos do chat, no id da
  conversa. As duas linhas do tempo não se encontram.
- `papelDoAgente` deduz a sala só pelo nome do agente. `faseDaFerramenta` marca
  todo `shell` como `testing`, inclusive leitura.
- `ai ops cost --kiro`: 6.937,72 de 7.659,78 créditos (91%) sem etapa atribuída.
- `ai plan approve` não emite evento de fluxo, embora a MON-007 RN-6 peça.
- 95 sessões do Kiro têm `parent_session_id` e id próprio. Nenhuma tem evento,
  mas todas são anteriores à instalação dos hooks: isso não prova que o
  subagente deixa de disparar hook.

## Regras de negócio

- RN-1: demanda, sessão, etapa e agente são campos distintos. `sessionId` é a
  conversa; `traceId` é a demanda quando há vínculo e a sessão quando não há.
- RN-2: o vínculo nasce de evidência explícita: comando `ai` com o id de uma spec
  existente ou escrita na pasta dessa spec. Ler ou listar outra spec não vincula.
  Uma sessão pode trocar de demanda; os eventos antigos não são reescritos.
- RN-3: toda etapa exibida tem origem `declarada` (comando `ai`), `delegada`
  (subagente) ou `inferida` (ação observada), nessa precedência, com o motivo.
  Sem evidência, a etapa é `desconhecida`.
- RN-4: `shell` é classificado pelo comando em leitura, escrita, teste ou outro.
  Comando composto usa a ação de maior efeito: escrita, teste, leitura. Padrões
  de teste e caminhos de produto próprios do alvo vêm do contrato.
- RN-5: o texto do comando não é gravado no evento; só a classe e o motivo curto.
- RN-6: o modelo exibido é o usado. O previsto para a etapa aparece ao lado; um
  nunca substitui o outro. `auto` continua `auto`.
- RN-7: a política de fluxo vive no contrato do alvo, com modo `off`, `warn` ou
  `block`, e default `off`. O primeiro uso é em `warn`. Passar a `block` é decisão
  humana, depois de medir falso positivo.
- RN-8: demanda pequena pode ser feita no chat. A delegação de `code` só é cobrada
  quando o plano tem risco pelo critério de G2 já existente. A revisão é de
  agente diferente do que escreveu.
- RN-9: o fim do turno confere o diff, porque edição por script escapa da
  classificação do comando. Alteração anterior à sessão não é atribuída a ela.
- RN-10: custo só vem de medição. Turno com mais de uma etapa é `misto`, sem
  rateio.
- RN-11: hook e monitor não chamam modelo. Falha de observação não derruba a
  sessão.
- RN-12: o `src/` não conhece nome de repositório, produto nem caminho de máquina.

## Critérios de aceite

- **CA-1** — When a sessão executa `ai` com o id de uma spec existente ou escreve na pasta dela, the system shall gravar os eventos seguintes com `traceId` da demanda e manter `sessionId`; leitura de outra spec não muda o vínculo.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-2** — When o chat muda de atividade, the system shall gravar a etapa com origem `declarada`, `delegada` ou `inferida` e o motivo; sem evidência, `desconhecida`.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-3** — When uma ferramenta `shell` roda, the system shall classificar o comando em leitura, escrita, teste ou outro, sem gravar o texto do comando.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-4** — When `ai plan approve` registra a decisão, the system shall emitir o passo `plan` com quem aprovou ou com a dispensa.
  prova: `unit:scripts/check-monitor-fidelity.mjs`
- **CA-5** — When a política está em `warn` e há edição de produto sem spec aprovada, `code` de risco sem delegação ou revisão pelo próprio autor, the system shall registrar o alerta e permitir a ação.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-6** — If a política está em `block` e ocorre uma dessas violações antes da ação, then the system shall recusar com o motivo e a correção; em `off`, nada muda.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-7** — When o turno termina com arquivo de produto alterado por script durante a sessão, the system shall apontar a alteração não observada e ignorar o que já estava alterado antes.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-8** — When há demanda ativa, the UI shall mostrar etapa e origem, próximo portão, provas por critério, modelo previsto e usado, custo medido e alertas, no 3D e na visão técnica.
  prova: `unit:scripts/check-monitor-ui.mjs`
- **CA-9** — When um turno medido cobre mais de uma etapa, the system shall mostrar o custo como `misto`, sem dividir o valor.
  prova: `unit:scripts/check-kiro-usage.mjs`
- **CA-10** — When evento antigo ou de provedor sem subagente é lido, the system shall continuar exibindo-o, sem reescrever o log.
  prova: `unit:scripts/check-monitor-fidelity.mjs`

## Pendências antes do código

### P-1 (medido em 23/12/2026, Kiro CLI 2.16.2, workspace descartável em /tmp)

- O subagente dispara os hooks **dele** (`agentSpawn`, `userPromptSubmit`,
  `preToolUse`, `postToolUse`, `stop`) e recebe um `session_id` próprio
  (`6d8902cc-…`), diferente do pai. Na sessão do harness, o `agentId` dele vira
  `worker@kiro` pelo `--agent` do JSON de cada agente.
- O pai **não duplica**: a chamada aparece só como `preToolUse`/`postToolUse`
  do pai com `tool_name: use_subagent`; o trabalho do filho vem só pelos hooks
  do filho.
- **O nome da ferramenta real é `use_subagent`**, não `subagent`. O arquivo do
  orquestrador tem `subagent` em `tools`, mas o hook recebe `use_subagent`.
- **O payload de delegação não tem `agent_name` no nível esperado**: vem
  `tool_input.command: "InvokeSubagents"` e
  `tool_input.content.subagents[]` com `agent_name` e `query`. `delegatedAgents()`
  acha o nome (percorre o objeto), e `isDelegationTool('kiro','use_subagent')` é
  verdadeiro; o encadeamento do harness depende disso estar coberto por check.
- **Sem `session_id` nos hooks do pai**: os payloads do agente raiz (`agenteSpawn`,
  `userPromptSubmit`, `preToolUse`, `stop`) não trazem `session_id`; o id do pai
  chega só via `KIRO_SESSION_ID` do ambiente. Nos hooks do filho o `session_id`
  vem no payload. Sem `parent_session_id` no payload do filho: o vínculo pai →
  filho tem de usar `parentId = agentId` do pai que delegou (o `agentId` derivado
  do `--agent`), e o filho sabido pelo `session_id` da chamada.
- O `postToolUse` do pai traz `tool_response: {success: true, result: [...]}` e
  o `stop` traz `assistant_response`. O `preToolUse` do filho tem `tool_name:
  read` e `summary`; o `postToolUse` tem `tool_response.items`.
- A sessão do subagente **não aparece** como `.json` em `~/.kiro/sessions/cli`
  neste ambiente (o arquivo não foi encontrado); o `session_id` do payload é
  a fonte do filho. Conferir em outro alvo antes de cruzar com `KiroUsage`.
- Consequência para CA-2: o evento `delegada` do filho não pode ser contado em
  dobro pelo evento `use_subagent` do pai; o `tool_name` do matcher precisa
  aceitar `use_subagent`; e a etapa vem do `agent_name` em `content.subagents[]`.

### P-2 (pendente)

- Confirmar a versão do Kiro usada no teste e registrar os payloads sem
  conteúdo de prompt.

## Não-objetivos

- Obrigar delegação em toda demanda.
- Provar que delegar é melhor: a comparação chat x delegação é um experimento
  posterior, com demandas semelhantes e resultado apenas indicativo.
- Controlar o agente pela tela, reescrever o escritório 3D ou o log antigo.
- Ligar `block` em qualquer alvo nesta entrega.
