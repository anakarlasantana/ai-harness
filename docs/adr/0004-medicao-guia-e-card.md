# ADR 0004 — Medição de custo, guia da auditoria e campos do card

- **Estado:** aceito
- **Data:** 2026-12-10
- **Relaciona:** ADR 0001 (plano), 0002 (custo por etapa), 0003 (um lugar só)

---

## 1. Contexto — três lacunas medidas

| # | Lacuna | Evidência |
| :-: | :--- | :--- |
| 1 | **Custo nunca foi medido** | `ai ops cost` mostrava `9.50` esperado e `0.00` medido; `.harness/tasks/` vazio. A tabela de custo era aplicada, mas invisível |
| 2 | **A auditoria só era legível por quem a escreveu** | sem guia de "o que era o problema, o que foi feito, como testar"; o card era preenchido à mão |
| 3 | **Segundo produtor de laudo** | `runLegacyAudit` escrevia em `qa-harness/laudos/`, o ciclo novo em `auditorias/<ID>/`. Dois vereditos para a mesma demanda |

## 2. Decisão

### 2.1 Medição de custo (spec · implementação · auditoria)

- `ExecutionRecord.cost[]`: uma entrada por etapa, com `model`, `effort`,
  `credits` (multiplicador de `agents.credits`) e `units`.
- `qa-harness/auditorias/<ID>/custo.json`: consolidado por **fase**
  (`spec`, `implementacao`, `auditoria`).
- `ai ops cost --id <ID>`: lê o `custo.json` e mostra a demanda inteira.
- A auditoria registra `credits: 0` e o que consumiu (execuções, capturas):
  auditoria sem modelo é um fato a declarar, não a esconder.

> **ERRATA (2026-12-10): a limitacao abaixo e FALSA.** O Kiro grava o credito
> real por turno (`metering_usage` em `~/.kiro/sessions`). O `KiroUsage` (ADR 0005)
> le esse valor e o multiplicador virou fallback declarado.
>
> ~~A CLI do Kiro nao devolve consumo por chamada: o numero e unidade x
> multiplicador, proporcao e nao fatura.~~

### 2.2 Guia da auditoria (`auditorias/<ID>/README.md`)

Gerado a cada `--auditar`, com 8 seções: problema, o que foi feito, como foi
feito (o passo a passo do harness), resultado por critério, evidências, **como
testar à mão**, pendências e consumo.

A seção "como testar à mão" vem do **template do alvo**
(`.harness/templates/README-auditoria.md`), porque subir ambiente e gerar token
é conhecimento do time, não da demanda. O resto é número real da rodada.

### 2.3 Campos de QA do card (`auditorias/<ID>/card/`)

Formato do `.kiro/steering/preencher-subtask-qa.md`:

| Campo | Conteúdo |
| :--- | :--- |
| `Custom.PreRequisitos` | dependências, repos/branches/commits, ambiente, perfis, dados |
| `Microsoft.VSTS.TCM.Steps` | `<ol>` com caso → caminho → resultado esperado; endpoint/status quando API |
| `Custom.2f4ff029-…` | resultado X/Y, arquivos, **capturas como anexos com `<a href>`**, pendências |

Regras de economia do guia adotadas: não ler código; **um** payload
(`payload-update.json`) para uma única chamada; campo já preenchido vira
comentário, não sobrescrita.

**O harness não publica.** `--publicar-card` é explícito, e depende do MCP com
PAT — a regra de `GuardExpectations` (o agente não escreve remoto sozinho)
continua valendo.

### 2.4 Laudo único (`LaudoPath`)

Os três produtores convergem para `auditorias/<ID>/laudo.md` (ou
`laudo-<sufixo>.md`). O fluxo `ai verify audit <ID>` sem etapa foi
**descontinuado** (exit 3, com a instrução do substituto).

## 3. Consequências

### Positivas

- Custo por demanda e por fase, medido e comparável.
- Qualquer pessoa entende e reproduz a auditoria sem falar com o autor.
- O card é preenchido no formato do time, com evidência anexada.
- Um veredito por demanda.

### Negativas / custos aceitos

- **O custo não é fatura** (limitação do provedor, declarada no README e aqui).
- `qa-harness/` exige `auditorias/` como única subpasta: qualquer artefato novo
  de demanda vai para dentro dela.
- `--publicar-card` sem MCP ativo falha — e falhar é melhor que fingir que
  publicou.

## 4. Verificação

| Afirmação | Check |
| :--- | :--- |
| custo é registrado por etapa | `check-cost-report.mjs` |
| `custo.json` existe e soma por fase | `check-cost-report.mjs` |
| README tem as 8 seções | `check-card-readme.mjs` |
| payload tem os 3 campos do guia | `check-card-readme.mjs` |
| anexos citados no campo de evidências | `check-card-readme.mjs` |
| laudo único | `check-audit-dir.mjs` |

## 5. Referências

- `.kiro/steering/preencher-subtask-qa.md` — formato dos campos do card
- ADR 0002 §4 — multiplicadores de crédito do Kiro
- ADR 0003 — a auditoria em um só lugar
