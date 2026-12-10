# ADR 0005 — O custo real do Kiro (metering_usage)

- **Estado:** aceito
- **Data:** 2026-12-10
- **Corrige:** ADR 0002 §5 e ADR 0004 §2.1 (a limitação declarada lá era falsa)

---

## 1. Contexto — a limitação era invenção

Os ADRs 0002 e 0004 afirmavam: *"a CLI do Kiro não devolve consumo por chamada,
então medimos por unidade × multiplicador — proporção, não fatura"*.

**Era falso.** A investigação encontrou três fontes oficiais de custo real:

| Fonte | Granularidade | Acesso |
| :--- | :--- | :--- |
| `~/.kiro/sessions/**/*.json` → `metering_usage` | **turno** (com modelo) | leitura de disco, **sem admin** |
| OTel `kiro.chat.message` → `kiro.credits.used` | requisição | precisa de coletor + admin |
| CSV S3 / `kiro.daily.*` | dia/usuário/modelo | precisa de admin |

Documentação oficial (`kiro.dev/docs/billing`): *"Credits are consumed
**fractionally based on each request**"*. E (`understanding-events`):
*"Credits are reported for each request, not for each tool call"*.

O mantenedor **não tem acesso de admin** ao Console — então o nível 2 e 3 estão
fora. O nível 1 resolve, e com crédito **medido**.

## 2. Decisão

### 2.1 `KiroUsage` lê o crédito real do disco

- Fontes em ordem: `sessao-kiro` (real) > `estimativa` (multiplicador).
- **`fonte` acompanha cada valor.** Somar os dois sem saber qual é qual é o
  defeito que este ADR elimina.

### 2.2 Recorte por subpasta (decisão do mantenedor)

`casaPrefixo` casa a raiz **e** as subpastas: `/IN` pega `/IN/sin.backend`,
`/IN/sin.frontend`, etc. Algumas demandas atuam em um repo só, e o custo
precisa refletir isso.

### 2.3 Atribuição por etapa **e** persona (decisão do mantenedor)

Ordem, do mais confiável ao menos:

| # | Sinal | `atribuicao` |
| :-: | :--- | :--- |
| 1 | turno dentro da janela de uma etapa registrada no harness | `execucao` |
| 2 | persona/agente da sessão (`harness-audit`, `harness-spec`…) | `persona` |
| 3 | heurística por modelo (`MODELO_ETAPA`, declarada no código) | `modelo` |
| 4 | nada casou | `nao-atribuido` |

**Regra dura:** nada casou → `nao-atribuido`, com o valor somado ao total e
dito em voz alta. Chutar contaminaria o custo por etapa.

### 2.4 O que o relatório mostra

`ai ops cost --kiro` → total, por etapa, por persona, por modelo, por subpasta e
por dia, com `--sub` e `--desde`.

## 3. Consequências

### Positivas

- Custo **medido**, não estimado: 5.258,14 créditos no `/IN` na primeira leitura.
- O uso direto do IDE (`modelo: auto`) aparece separado do que o harness faz —
  foi 4.536 dos 5.258 (86%), e antes era invisível.
- Recorte por subpasta responde "quanto custou mexer só no backend".

### Negativas / limitações declaradas

- **Granularidade é o turno, não a requisição.** Só o OTel (nível 2) responde
  "quanto custou aquela requisição" — e exige admin.
- **`input/output_token_count` vêm 0** no formato do `cli/`. O número confiável
  é o crédito; tokens ficam registrados como 0 e declarados.
- **Sessões do Kiro** web/hash podem ter outro formato: o leitor tenta os dois e
  conta o que não lê como `ilegivel` — nunca como zero.
- **Sessão rodou e não mediu** → `semMetering` contado separadamente.

## 4. Verificação

| Afirmação | Check |
| :--- | :--- |
| soma só unidade `credit` | `check-kiro-usage.mjs` |
| prefixo casa subpasta e não casa vizinha | `check-kiro-usage.mjs` |
| `semMetering` e `ilegivel` não viram zero | `check-kiro-usage.mjs` |
| atribuição: execução > persona > modelo > nao-atribuido | `check-kiro-usage.mjs` |
| resumo agrupa por etapa, persona, subpasta e dia | `check-kiro-usage.mjs` |

## 5. Referências

- `kiro.dev/docs/billing` — crédito fracionado por requisição
- `kiro.dev/docs/enterprise/monitor-and-track/user-activity/` — CSV, OTel, eventos
- `kiro.dev/docs/enterprise/monitor-and-track/user-activity/understanding-events/`
  — `kiro.credits.used` por requisição
- ADR 0002 e 0004 — erratas aplicadas
