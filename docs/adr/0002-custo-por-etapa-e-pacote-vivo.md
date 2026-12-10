# ADR 0002 — Custo por etapa, repo inferido e pacote que fecha em 100%

- **Estado:** aceito
- **Data:** 2026-12-10
- **Decisores:** mantenedor do `ai-harness` + squad SIN
- **Relaciona:** ADR 0001 (plano de teste nasce com a spec e é medido)

---

## 1. Contexto — três defeitos medidos

| # | Defeito | Evidência |
| :-: | :--- | :--- |
| 1 | A auditoria escolhia o repo **em ordem alfabética** | a 71354 foi auditada no repo de infra do squad e concluiu "a feature ainda não está no código" com o código implementado no repo da demanda |
| 2 | A tabela de custo por etapa **nunca era aplicada** | `resolveStageModel` lia só `models[stage]`; o alvo declara `agents.byStage` e não declara `models` → tudo caía no `defaultModel`. A tabela do `ai ops alloc` era decorativa |
| 3 | O pacote contava **só a última rodada** | correção apagava a prova do problema; regressão introduzida pelo ajuste passava invisível |

O pedido do mantenedor fixou a régua: **etapa que analisa e valida o código
atual para criar a spec usa o modelo mais inteligente; implementação usa o mais
barato** — e o pacote se atualiza até a demanda estar 100%, seja qual for a
natureza dela.

## 2. Decisão

1. **Repo é inferido pela demanda**, nunca por sorte:
   `--repo` > filha (`[Frontend]`/`[Backend]`/`[DBA]`) > texto da spec > repo
   único declarado > **erro com motivo**. Repo de infraestrutura nunca entra.
   A origem da decisão **sempre** é impressa.
2. **A alocação por etapa é aplicada**: `byDemand > byStage > models >
   default`, com `--effort` repassado à CLI. As travas de qualidade do
   `AgentAllocator` continuam (julgamento nunca `fast`; lição incompleta
   bloqueia `fast` no `code`).
3. **Custo é medido**: `agents.credits` (multiplicador real do Kiro) +
   `ai ops cost` (esperado da configuração e real medido) + `consumo.md` no
   pacote.
4. **O pacote é documento vivo**: rodadas acumuladas, `pendencias.md` com o que
   fechou, `reauditoria.md` com o que **abriu** depois de uma correção, e
   `LEIA-ME.md` com a completude. `100%` só com portão limpo **e** decisão
   `approved`.

## 3. Fundamentação

- **Lauren Tan, 2:58** — correção vira check determinístico, não prosa. Por isso
  cada item acima tem `check-*.mjs` próprio.
- **Böckeler, *Harness engineering*** — *"increase the system quality, all with
  the added benefit of fewer wasted tokens"*: qualidade e custo não são trade-off
  quando o sensor é computacional.
- **Jain, *Are Harnesses Worth the Cost?*** — harness se avalia por
  confiabilidade **dividida pelo custo**; daí a medição ser item de decisão e
  não relatório opcional.
- **Anthropic, *Building effective agents*** — *"poka-yoke your tools"*: a coluna
  `Caminho` restrita, o motivo obrigatório na reauditoria e o repo proibido de
  ser infraestrutura tornam o erro difícil, não apenas proibido.

## 4. O que muda de custo, com número

Multiplicadores reais do Kiro (`kiro-cli chat --list-models`, 11/12/2026):

| Etapa | Natureza | Modelo | Créditos |
| :--- | :--- | :--- | ---: |
| `spec` | análise + leitura do código atual | `claude-opus-5.5` | 2.00 |
| `plan` | análise e fatiamento | `gpt-5.6-terra` | 2.20 |
| `rework` | causa raiz | `gpt-5.6-terra` | 2.20 |
| `review` / `ship` | julgamento leve | `gpt-5.6-luna` | 0.60 |
| `qa` / `constraints` | julgamento com contexto grande | `glm-5` | 0.50 |
| `debug` | diagnóstico | `deepseek-3.2` | 0.25 |
| **`code` / `sync` / `simplify`** | **implementação** | **`qwen3-coder-next`** | **0.05** |

Custo esperado da configuração: **9.50** (uma unidade por etapa). Com tudo no
default (1.00 × 12 etapas) eram **12.00** sem nenhuma otimização real — e a
etapa de implementação, a mais frequente, custava 20× o necessário.

## 5. Consequências

### Positivas

- Implementação 20× mais barata; análise continua no modelo forte.
- Auditoria não erra mais de repositório — o defeito custou uma rodada inteira.
- O pacote conta a história completa: quantas rodadas, o que fechou, o que abriu.
- Custo medido, não presumido.

### Negativas / custos aceitos

- **`agents.credits` precisa ser atualizado** quando a tabela do Kiro muda. Sem
  isso, o relatório avisa (`modelo sem multiplicador — 1.00x assumido`) em vez
  de mentir.
> **ERRATA (2026-12-10): a limitacao abaixo e FALSA.** O Kiro grava o credito
> real por turno em `~/.kiro/sessions/**` (`metering_usage`, `unit: "credit"`) e a
> documentacao oficial confirma (`kiro.credits.used` por requisicao no OTel).
> O `KiroUsage` (ADR 0005) le esse valor; o multiplicador fica so como
> **fallback**, marcado `fonte: estimativa`. Texto original preservado abaixo.
>
> ~~Custo real por tokens ainda nao e lido do provedor (a CLI do Kiro nao devolve
> consumo por chamada). Medimos por unidade x multiplicador, que e proporcao,
> nao fatura.~~
- **Completude exige `approved`**: uma demanda com P3 declarado fica em
  `approved_with_restrictions` e o pacote **não** fecha em 100%. É política
  conservadora de propósito.

## 6. Verificação (não é prosa)

| Afirmação | Check |
| :--- | :--- |
| repo vem da demanda, infra nunca | `check-repo-inference.mjs` |
| a alocação por etapa é aplicada | `check-alloc-applied.mjs` |
| plano auditado é o da spec, não cópia | `check-plan-path.mjs`, `check-audit-plan.mjs` |
| pacote acumula rodadas e fecha em 100% | `check-package-rounds.mjs` |
| pacote no molde do time | `check-qa-package.mjs` |

## 7. Referências

- Tan, Lauren. *All Code Is Slop (Except Mine)*. AI Engineer CODE, 11/nov/2026.
- Böckeler, Birgitta. *Harness engineering for coding agent users*.
  martinfowler.com, 02/abr/2026.
- Jain, Naresh. *Are Harnesses Worth the Cost?* martinfowler.com, 13/out/2026.
- Anthropic. *Building effective agents*. 19/dez/2024.
- Kiro CLI — `chat --list-models` (multiplicadores de crédito), 11/dez/2026.
