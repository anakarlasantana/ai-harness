# Auditoria da demanda <ID> — <título>

**Estado:** <completude>
**Última rodada:** <rodada> · <data>
**Custo medido:** <custo>
**Decisão:** <decisão>

Este documento responde, para qualquer pessoa: **o que era o problema, o que
foi feito, como foi feito, como conferir e como testar**.

---

## 1. O problema

<história/requisito resumido do requisito.md>

**Critérios de aceite:** <CA-1 … CA-n>

## 2. O que foi feito

| Etapa | O que aconteceu | Onde |
| :--- | :--- | :--- |
| Spec | requisito com critérios e prova | `spec/<ID>-<slug>/requisito.md` |
| Plano de teste | CTs feliz/triste, coluna `Caminho` | `spec/<ID>-<slug>/plano-de-teste.md` |
| Implementação | commits na branch | `<repo>@<branch>` |
| Auditoria | laudo + portão + pacote | esta pasta |

**Arquivos alterados:** <lista do diff>

## 3. Como foi feito (passo a passo do harness)

| # | Etapa | Comando | Artefato |
| :-: | :--- | :--- | :--- |
| 1 | Spec + esqueleto do plano | `ai spec new <ID> "<título>"` | `requisito.md`, `plano-de-teste.md` |
| 2 | Implementação (TDD) | `ai build code T-1 --spec <ID> --repo <repo>` | commits, diff |
| 3 | Preencher o plano com o código pronto | edição | plano com CTs reais |
| 4 | Mapa de impacto | `ai verify audit <ID> --impact` | `impacto.md` |
| 5 | Medir o plano | `ai verify audit <ID> --plan` | cobertura feliz/triste |
| 6 | Executar e capturar | `--run` + Playwright | `resultado-ct.json`, `evidencias/` |
| 7 | Auditar tudo | `ai verify audit <ID> --auditar` | `laudo.md`, `pacote/` |
| 8 | Corrigir e reauditar | `--auditar --reauditoria "<motivo>"` | `laudo-rodada-N.md` |

## 4. Resultado por critério

<tabela gerada: CA → CT → resultado → evidência>

## 5. Evidências

<lista de capturas com descrição da inspeção>

## 6. Como testar à mão

<seção vinda do template do time>

## 7. Pendências

<lista viva do portão, com motivo>

## 8. Consumo

<custo por etapa e por fase>
