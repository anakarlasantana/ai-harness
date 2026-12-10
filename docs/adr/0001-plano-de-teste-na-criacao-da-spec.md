# ADR 0001 — O plano de teste nasce com a spec, e é medido por check

- **Estado:** aceito
- **Data:** 2026-12-09
- **Decisores:** mantenedor do `ai-harness` + squad SIN (workspace `/IN`)
- **Substitui:** a prática de "o agente escreve `plano-testes.md` na hora da
  auditoria", em que o plano só existia depois do código pronto

---

## 1. Contexto

No `/IN`, o plano de testes nasce **depois** do código, quando alguém lembra de
rodar `ai verify audit <ID> --plan`. Duas consequências medidas:

1. `spec/71354-editar-capacidade-em-curso-sem-perfil/plano-de-teste.md` existe,
   é detalhado (CT-A1…CT-B12, fase antes/depois), e **nada o mede**. É prosa.
2. O pacote de QA da HU 59076 (`pacote-qa-59076/`) foi montado à mão —
   `documentos/`, `prints/`, `evidencias-59076.html` com as imagens em base64.
   Bom resultado, custo de mão de obra por HU, sem garantia de repetibilidade.

A pergunta do mantenedor foi: **criar o plano de teste junto com a spec, já
cobrindo caminho feliz e caminho triste, no molde de um pacote de QA real,
mantém qualidade gastando pouco crédito?**

## 2. Decisão

> **Revisão de 09/12/2026 (substitui os itens 1 e 3 abaixo).** O plano nasce
> com a spec, mas **vazio**: `spec new` grava o esqueleto (colunas + lembrete
> dos critérios e categorias a cobrir), **sem CT inventado**. O plano é o
> **roteiro da auditoria de código que já existe**: só é executado **depois da
> implementação**, e `--plan` / `--pacote` recusam rodar sem implementação
> detectada (`--sem-implementacao` força, com aviso registrado). Ver §8.

1. `ai spec new <ID> "<título>"` passa a gravar **dois** arquivos:
   `spec/<ID>-<slug>/requisito.md` e `spec/<ID>-<slug>/plano-de-teste.md`
   (esqueleto vazio, com a estrutura e os lembretes).
2. O plano ganha a coluna **`Caminho`** (`feliz` | `triste` | `regressao`).
3. Um módulo determinístico — `src/audit/PathCoverage.ts` — mede a cobertura de
   caminho feliz/triste e a entrega ao portão (`--plan` e `--gate`), **quando o
   plano é executado** (isto é, com a implementação presente).
4. `spec/` é a **fonte única** do plano. `.harness/audit/<ID>/plano-testes.md`
   passa a ser cópia **gerada** (`--plan --materialize`), nunca segunda verdade.
5. `ai verify audit <ID> --pacote` monta o pacote de QA no molde do 59076
   (`documentos/`, `prints/` numerados, `evidencias-<ID>.html` com imagens
   embutidas, `LEIA-ME.md`).
6. **Nenhuma das etapas 1–5 chama modelo.** Custo de crédito: zero.

## 3. Fundamentação (as fontes e o que cada uma decidiu)

### 3.1 Lauren Tan, *All Code Is Slop (Except Mine)* — AI Engineer CODE, 11/nov/2026

Registro já existente em `docs/arquitetura.md` §1 e §10:

```
1. código determinístico   API · arquitetura · refactor · lint · tipos · testes   ← MAIS FORTE
2. verificação em runtime  rodar o produto, observar
3. prosa                   regras · skills · AGENTS.md                           ← MAIS FRACO
```

- **2:58** — "correção vira check determinístico, não linha no AGENTS.md".
- **pitfall #13** — "compilar só prova que compila; exija evidência real".

**O que decidiu aqui:** um `plano-de-teste.md` que ninguém mede é **camada 3**.
Gerar o plano em `spec new` só se justifica se ele **virar check**. É por isso
que o item 3 (decisão) existe e é entregue **no mesmo commit** do item 1 — guia
sem sensor é dívida de prosa.

### 3.2 Birgitta Böckeler, *Harness engineering for coding agent users* — martinfowler.com, 02/abr/2026

Definição: *"the term harness has emerged as a shorthand to mean everything in
an AI agent except the model itself — **Agent = Model + Harness**"*.

Objetivo de um bom harness externo, nas palavras dela: *"it increases the
probability that the agent **gets it right in the first place**, and it provides
a **feedback loop that self-corrects** as many issues as possible before they
even reach human eyes. Ultimately it should reduce the review toil and
**increase the system quality, all with the added benefit of fewer wasted tokens
along the way**."*

Vocabulário dela, adotado literalmente no código:

| Termo | Definição (Böckeler) | Onde está neste harness |
| :--- | :--- | :--- |
| **Guide** (feedforward) | "anticipate the agent's behaviour and **steer it before it acts**" | plano nasce com a spec, antes do código |
| **Sensor** (feedback) | "observe after the agent acts" | `--plan`, `--gate`, `--pacote` |
| **Computational** | determinístico | `PathCoverage` (0 crédito) |
| **Inferential** | julgamento de modelo | só na revisão de código (personas) |

**O que decidiu aqui:** o plano entra como **guide** e é cobrado por **sensor
computacional**. A citação dela sobre o write-up da OpenAI — *"Our most difficult
challenges now center on designing environments, feedback loops, and control
systems"* — e a da Stripe (*"shift feedback left"*) sustentam antecipar o plano
em vez de descobrir a lacuna na auditoria.

### 3.3 Naresh Jain, *Are Harnesses Worth the Cost?* — martinfowler.com, 13/out/2026

Resumo publicado: *"An experiment asks whether a **behavioral harness** can
improve the reliability of **cost-optimized coding models**."*

**O que decidiu aqui:** é literalmente a pergunta do mantenedor. **Não** citei
números deste artigo porque não li o corpo — a limitação fica registrada em vez
de virar evidência inventada. O que ele fixa é o **critério de avaliação**:
harness se julga por confiabilidade **dividida pelo custo**, não por
confiabilidade pura. Daí a regra "custo 0, ou declarado no contrato".

### 3.4 Simon Willison, *Designing agentic loops* — 30/set/2025

*"A common theme in all of these is **automated tests**. The value you can get
from coding agents and other LLM coding tools is **massively amplified by a
good, cleanly passing test suite**."*

E, sobre quando vale montar um loop agêntico: *"problems with **clear success
criteria** where finding a good solution is likely to involve (potentially
slightly tedious) **trial and error**"*.

**O que decidiu aqui:** o retorno do crédito está na suíte/verificação, não em
pedir ao modelo que "pense nos casos tristes". Por isso os casos tristes
obrigatórios são **enumerados pelo harness** (contrato), não improvisados pelo
agente a cada HU — e o plano declara o critério de sucesso de cada CT antes de
existir código.

### 3.5 Anthropic, *Building effective agents* — 19/dez/2024

- *"we recommend finding the **simplest solution possible**, and only increasing
  complexity when needed"*
- *"**automated testing helps verify functionality, human review remains
  crucial** for ensuring solutions align with broader system requirements"*
- *"plan to invest just as much effort in creating good **agent-computer
  interfaces (ACI)**"* e *"**Poka-yoke your tools**"*

**O que decidiu aqui:** (a) nada de framework novo — `PathCoverage` é regex e
tabela, como o `TestPlanParser`; (b) o template do plano é ACI: campo com nome
óbvio vale mais que instrução em prosa; (c) poka-yoke: coluna `Caminho` com
valor restrito e `n/a <item>: <motivo>` exigindo motivo — errar fica difícil em
vez de apenas proibido.

### 3.6 Birgitta Böckeler, *Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl* — 15/out/2025

**Limitação declarada:** o corpo do texto não abriu nas tentativas de acesso
(404/403 no índice do martinfowler.com). Do índice, o seguro é o
**enquadramento**: SDD é tratado como *"making sense of spec-driven development"*
— fenômeno a ser comparado e entendido, com custo de cerimônia — e não como
padrão obviamente superior.

**O que decidiu aqui (a crítica que o desenho absorve):** o risco central do SDD
é **cerimônia dupla** — o mesmo requisito em dois lugares que divergem. No `/IN`
esse risco já é real: `findSpec` lê `spec/` **e** `.kiro/specs`, e o `--plan`
lia um terceiro lugar. Daí a decisão 4: **uma fonte só**, com cópia gerada e
explícita para o diretório de auditoria.

## 4. Alternativas consideradas e por que foram rejeitadas

| Alternativa | Por que não |
| :--- | :--- |
| **A. O agente escreve o plano com o modelo ao criar a spec** | É camada 3 (Tan). Custo por spec, variância alta, e o resultado continuaria sem check. Pior em qualidade **e** em crédito. |
| **B. Plano mora só em `.harness/audit/<ID>/plano-testes.md`** | Não é versionado no repo do produto, some entre sessões, e o dev não o vê antes do código — deixa de ser *guide*. |
| **C. Plano em `spec/` e em `.harness/audit/`, ambos editáveis** | É a cerimônia dupla do §3.6: duas verdades que divergem em silêncio. |
| **D. Cobrar caminho triste só na revisão de código (inferential)** | Custa crédito por HU e é opinião; cobertura de caminho é dado mensurável, logo pertence à camada 1. |

## 5. Consequências

### Positivas

- Caminho triste deixa de depender de memória: `requirePathCoverage: true`
  reprova plano só-feliz, e `n/a <item>: <motivo>` mantém a dispensa visível.
- Pacote de QA repetível e barato: o mesmo comando monta `documentos/`,
  `prints/` e o HTML de evidências — sem refazer à mão por HU.
- Zero crédito de modelo nas etapas novas.

### Negativas / custos aceitos

- **Mais um arquivo por spec** para o humano ler (mitigado: nasce preenchível e
  o `--plan` diz exatamente o que falta).
- **Migração**: planos antigos (ex. `59076`) não têm coluna `Caminho`. O parser
  emite **aviso**, nunca erro — retrocompatível por construção.
- **Cobertura de caminho é sintática**: prova que existe um CT triste para cada
  categoria, não que o CT triste é *bom*. Juízo de qualidade continua humano
  (Anthropic §3.5: *human review remains crucial*).

## 6. Como a decisão é verificada (não é prosa)

| Afirmação deste ADR | Artefato que a prova |
| :--- | :--- |
| `spec new` cria o plano | `scripts/check-spec-plan.mjs` |
| o plano gerado é legível e medível | `scripts/check-spec-plan.mjs` + `check-audit-plan.mjs` |
| plano só-feliz é reprovado | `scripts/check-plan-path.mjs` |
| plano real do 59076 continua lendo igual | `scripts/check-audit-plan.mjs` (fixture real) |
| pacote sai no molde do 59076 | `scripts/check-qa-package.mjs` |
| custo zero | nenhum módulo novo importa `providers/` (leitura + `check-genericity`) |

## 8. Revisão de 09/12/2026 — o plano se executa depois da implementação

**O que mudou:** a versão original gerava, no `spec new`, um CT por critério +
os CTs tristes do contrato. O mantenedor apontou o erro de raciocínio: *"o plano
é um plano, mas só poderá ser executado após a implementação daquela spec — a
feature já deve estar no código para ser auditada"*.

**Por que a versão original estava errada:**

| Problema | Consequência |
| :--- | :--- |
| CT gerado sem o código | o "caminho triste" era genérico (`sem permissão`, `404`), não o da feature: qual perfil bloqueia, qual id não existe, qual regra recusa |
| `spec new` produzindo 9 CTs | parece cobertura, mas é template — exatamente a dívida de prosa que a Tan critica (2:58) |
| plano medido antes de existir código | reprova por lacunas que não são lacunas; treina a ignorar o sensor |

**O que a evidência do próprio time mostra:** os dois planos reais do workspace
(`59076`, `71354`) só conseguem ser específicos porque foram escritos **depois**
do código: lista fase A/B, perfil real (usuário 907), versão de área 53, curso
139, capacidade 48055, contagem de vínculos no banco. Nada disso existe no
momento da spec.

**Desenho revisado:**

1. `spec new` grava o esqueleto **vazio** (duas linhas de exemplo: `feliz` e
   `triste`, sem conteúdo) + lembrete dos critérios e categorias a cobrir.
2. `ai verify audit <ID> --plan` **recusa** rodar sem implementação detectada
   (`resultado-ct.json`/`execucoes.log`, ou diff de produto contra a base).
   `--sem-implementacao` força, e o motivo fica registrado na saída.
3. `--pacote` segue a mesma regra (`audit.package.requireImplementation`).
4. O pacote de QA resultante é o do molde do time: testes felizes **e tristes**,
   prints, evidências, documentos.

**O que da fundamentação original continua valendo:** o plano é documento de
auditoria medido por sensor computacional (Tan; Böckeler), a fonte é única
(`spec/`, §3.6), e o custo é zero. O que mudou é **quando** ele é preenchido.

## 9. Referências

- Tan, Lauren. *All Code Is Slop (Except Mine)*. AI Engineer CODE, 11/nov/2026
  (pirâmide em 2:02; check determinístico em 2:58; pitfall #13).
- Böckeler, Birgitta. *Harness engineering for coding agent users*.
  martinfowler.com, 02/abr/2026.
  <https://martinfowler.com/articles/exploring-gen-ai/harness-engineering.html>
- Jain, Naresh. *Are Harnesses Worth the Cost?* martinfowler.com, 13/out/2026
  (apenas o resumo do índice; corpo não lido — ver §3.3).
- Willison, Simon. *Designing agentic loops*. 30/set/2025.
  <https://simonwillison.net/2025/Sep/30/designing-agentic-loops/>
- Anthropic. *Building effective agents*. 19/dez/2024.
  <https://www.anthropic.com/engineering/building-effective-agents>
- Böckeler, Birgitta. *Understanding Spec-Driven-Development: Kiro, spec-kit,
  and Tessl*. martinfowler.com, 15/out/2025 (corpo inacessível; usado só o
  enquadramento do índice — ver §3.6).
