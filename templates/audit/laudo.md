# Laudo de Auditoria — <ID>

> Modelo genérico do `ai-harness` (`ai verify audit <ID> --laudo`). O alvo
> declara as seções obrigatórias em `audit.laudo.sections`; o portão confere
> que existem. Regra dura: nenhum caso sai como PASS sem artefato — o laudo
> preferir INCONCLUSIVO/BLOQUEADO-POR-DADO a inventar aprovação.

**Decisão:** `<approved | approved_with_restrictions | changes_required>`
**Motivo:** <uma ou duas linhas>
**Data:** <DD/MM/AAAA HH:MM> · **Conduzido por:** `ai verify audit`

## Decisão

<a decisão e o que a sustenta>

## Status por etapa

| Etapa | Status | Resumo |
| :--- | :---: | :--- |
| Leitura do requisito | ✅/⚠️/❌ | <AC, comentários, tasks> |
| Branch vs sprint | ✅/⚠️/❌ | `<n>` atrás / `<n>` à frente |
| Plano de testes | ✅/❌ | `<n>` CTs, mapa de impacto |
| Execução (specs) | ✅/⚠️ | `<n>/<max>` rodadas |
| Matriz de evidência | ✅/❌ | claro/escuro/largura/inspeção |
| Código (revisão) | ✅/⚠️/❌ | <personas aplicadas> |

## Resultado por requisito

| Caso | Requisito | Resultado | Evidência |
| :--- | :--- | :--- | :--- |
| CT-001 | R1 | ✅ PASS / ❌ FAIL (produto/teste/ambiente/dado) / ⚠️ BLOQUEADO-POR-DADO / ⏭️ INCONCLUSIVO | `evidencias/ct-001-...png`, resposta 200 |

## Cobertura de impacto

| Área (do impacto.md) | CT(s) | Resultado |
| :--- | :--- | :--- |
| <área> | CT-00n | ✅ / ❌ / n/a |

## Inspeção visual

<matriz de evidência: capturas, temas, larguras e quem inspecionou>

## Problemas encontrados

| # | Problema | Prioridade | Onde | Origem | Regra |
| ---: | :--- | :---: | :--- | :--- | :--- |
| 1 | <descrição> | P0/P1/P2/P3 | `arquivo:linha` | produto/teste/ambiente/dado | <regra> |

## Evidências

- <logs, capturas, respostas de API, saída de comando>

## Consumo

<se o provedor publica tokens/créditos; senão "não publicado pelo provedor">

## Limitações

- n/a <item>: <motivo obrigatório — o portão reprova item sem motivo>

## Portão

```
<saída de `ai verify audit <ID> --gate`>
```

## Observação para o QA

<o que falta para fechar; como reproduzir>
