---
id: MON-010
titulo: Correção dos alertas falsos da política de fluxo
tipo: Improvement
persona: Desenvolvedor que usa o chat com hooks
prioridade: ALTA
origem: sessão 73737 de 23/12/2026 (40 alertas revisao-propria falsos)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-23T17:49:40.378Z
aprovado_sha: 40766d7d195a5d171dcd15b122197ab689fa38a36437060880aae797c5ad44ab
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
plano_aprovado_por: harness:auto
plano_aprovado_conta: ""
plano_aprovado_em: 2026-12-23T17:49:44.238Z
plano_sha: cc48893eee2bf84dfc49669b24165df42faf51433f63f8e72233cea4e4945110
plano_risco: 8 tarefas (limite 3 sem G2)
plano_terminal: "false"
---

## História

Como desenvolvedor que usa o chat, quero que os alertas de fluxo indiquem só
o que de fato fugiu do combinado — com evidência do evento — para não perder
tempo acusando quem delegou ou quem só leu.

## Contexto (medido em 23/12/2026)

- Sessão a2d265d1… (73737): o orquestrador rodou `ai build review`; quem
  revisou foram code-reviewer, security-auditor e architecture-reviewer
  (`stageOrigin` ausente, `squad: review`; código `73737`). O alerta
  `revisao-propria` disparou 40 vezes; `escrita-sem-observacao` 1 vez.
- IDs numéricos não são reconhecidos por `knownSpecIds` (`73737-esc-…` vira
  `73737-esc-nos-…` pelo regex atual); `--spec 73737` é descartado.
- `delegatedStage` nunca vira true: ninguém é reconhecido como delegante.
- `npx` no fim de `RE_ESCRITA` e caminhos em `/tmp` contam como escrita de produto.

## Regras de negócio

- RN-1: id numérico (`73737`) e id com letra (`DEM-042`) são reconhecidos; o id
  é o prefixo antes do slug que começa em letra minúscula.
- RN-2: o valor de `--spec`, `--repo`, `--demanda` etc. é candidato a vinculo.
- RN-3: revisão só é `revisao-propria` quando o próprio agente do chat
  executou a etapa de revisão — delegar para `harness-review` ou rodar
  `ai build review` não é.
- RN-4: delegação (tool `subagent`/`use_subagent`/`Task` com agente de etapa)
  liga `delegatedStage`; o filho não alerta no lugar do pai.
- RN-5: um alerta é emitido uma vez por ocorrência (chave regra+etapa),
  não repetido a cada evento.
- RN-6: `npx`, leitura de path e escrita em `/tmp` não são escrita de produto.

## Critérios de aceite

- **CA-1** — When o alvo tem `spec/73737-esc-nos-modais` e a sessão roda `ai spec review 73737`, the system shall reconhecer o id `73737` e vincular a sessão a ele.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-2** — When o comando tem `--spec <ID>` com spec existente, the system shall vincular a sessão à demanda do `--spec`.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-3** — When o chat executa `ai build review 73737` (delegado) e os revisores rodam como `code-reviewer`, the system shall não emitir `revisao-propria`.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-4** — When o chat delega a um agente de etapa via `subagent`/`use_subagent`/`Task`, the system shall registrar `delegatedStage` e não alertar `code-risco-sem-delegacao`.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-5** — When a mesma violação persiste por vários eventos do mesmo turno, the system shall gravar um alerta por ocorrência (regra+etapa), não um por evento.
  prova: `unit:scripts/check-flow-policy.mjs`
- **CA-6** — When o comando é `npx` de ferramenta ou o caminho é `/tmp`, the system shall não classificar como escrita de produto.
  prova: `unit:scripts/check-flow-evidence.mjs`
- **CA-7** — When o evento de alerta é lido, the system shall mostrar a regra, a etapa e o motivo na tela uma vez (sem repetição).
  prova: `unit:scripts/check-monitor-ui.mjs`

## Não-objetivos

- Mudar o modo (`warn` → `block`); fica para depois de medido em `warn`.
- Controlar o agente pela tela.

## Histórico

- 2026-12-23T17:49:40.378Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha 40766d7d195a; avisos aceitos: 7
