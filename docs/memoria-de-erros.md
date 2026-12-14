# Memória de erros: o harness que aprende com o próprio bug

Este documento explica **por que** o `ai-harness` guarda lições e **como** elas
impedem que o mesmo erro volte. Não é opinião: cada decisão vem de uma fonte.

## 1. O problema

Sem memória, cada sessão reaprende o mesmo defeito. O `rework` de hoje não
alimentava o `code` de amanhã: `qaFeedbackHistory` existia, mas só era injetado
no próprio rework. O resultado é retrabalho recorrente — e o mesmo comentário de
revisão aparecendo em três PRs diferentes.

## 2. O que a pesquisa mostra

| Fonte | Contribuição | O que implementamos |
| :--- | :--- | :--- |
| **Reflexion** (Shinn et al., 2023) | Feedback vira **texto de reflexão** guardado em memória episódica e reusado no próximo episódio | a lição é uma reflexão escrita, não um log |
| **ExpeL** (Zhao et al., AAAI-24) | Insights em linguagem natural com **peso por recorrência** — ganham e perdem importância | campo `ocorrencias` + dedupe por causa raiz |
| **CoALA** (Sumers et al., 2023) | Separação episódica / semântica / procedural | task memory (episódica), lição (semântica), regra (procedural) |
| **Anthropic, context engineering** (2025) | "Context rot": despejar tudo degrada o recall | teto de 5 lições e ~600 tokens por prompt |
| **Google SRE, postmortem** | Lição sem **action item** não impede recorrência | `prevencao` obrigatória (teste, regra, guard ou tipo) |

Conclusão que guiou o desenho: **memória que não muda comportamento é arquivo
morto**. Por isso a prevenção é obrigatória.

## 3. O contrato

`.harness/memory/lessons/LES-<ano>-<slug>.md`

```yaml
id: LES-2026-get-course-plan-disparado-2x-por
origem: RW-2026-001
sintoma: "GET /course-plan disparado 2x por linha no Portfolio"
causa_raiz: "fetchMetadata sem cache por courseVersionId"
arquivos: [<repo>/src/views/regional/course-plan/useCoursePlan.ts]
tags: [duplicate-request, cache]
prevencao:
  tipo: teste
  referencia: "useCoursePlan.spec.ts::deduplica por courseVersionId"
ocorrencias: 2
estado: ativa
criada_em: 2026-12-08
```

Estados: `incompleta` (sem prevenção — não é injetada) · `ativa` · `promovida` ·
`aposentada`.

## 4. O ciclo

```
achado (laudo / e2e / auditoria)
  → ai fix RW-xxx               (triagem + dossiê com lições relacionadas)
  → patch aplicado
  → ai fix RW-xxx --verificar    (gates + veredito)
  → ai ops lessons capture       (lição + prevenção)
  → próxima task                 (recuperação injeta a lição certa)
  → x3 ocorrências → ai ops lessons promote  (sugere virar regra)
```

### 4.1 O caminho de quem NÃO tem prevenção (`lessons improve`)

A lição sem `prevencao` é o caso mais perigoso: ela existe, se repete e não
protege ninguém. Antes ela ficava em prosa e voltava; agora entra numa fila
priorizada por **recorrência**:

```bash
ai ops lessons improve            # fila + sugestão de check por lição
ai ops lessons improve --strict   # exit 1 quando há acionável (gate de CI)
ai ops lessons improve --min 3    # só o que repetiu 3x
```

O que a fila faz, em ordem:

1. **descarta** `aposentada`;
2. **separa** quem já tem prevenção (manda para `promote`);
3. **exige recorrência** (`--min`, default 2: uma vez é acaso);
4. **deriva o tipo de check** da causa raiz:

| Causa raiz menciona | Vira | Por quê |
| :--- | :--- | :--- |
| import, dependência, camada | **regra** (lint) | análise estática resolve, sem rodar o produto |
| segredo, token, permissão | **guard** | precisa **interromper** antes de acontecer |
| tipo, `any`, contrato | **tipo** | o compilador é mais barato que o teste |
| comportamento (o resto) | **teste** | só reproduzir o caminho prova |

5. **pontua** (`ocorrências × 3` + arquivo conhecido + causa raiz específica).

Nada é escrito: a saída é o **plano** (o quê, por quê, com qual prioridade). A
escrita continua em `promote --emit`, com decisão humana.

### 4.2 A dívida de prosa entra no laudo

`ProseGate` mede, no arquivo de regras do alvo, quantas regras **já poderiam ser
check**. Isso aparece no laudo como número e `arquivo:linha` — não como
recomendação genérica. Se o alvo declarar `audit.prose.maxDebt`, a dívida
**excessiva** vira pendência do portão; sem declaração, é registrada sem
bloquear (a política é do serviço).


## 5. Recuperação seletiva

`LessonRetriever` pontua por: arquivo em comum (+5), tag no objetivo (+3),
vocabulário em comum (até +3), recorrência (até +3). Sem arquivo em comum nem
tag, exige **dois** termos em comum — o que evita injetar lição irrelevante
(verificado: uma task de migration não recebe a lição de cache do frontend).

## 6. Por que não vetor/embeddings

O workspace já tem o knowledge graph (`graphify`). O grafo responde "onde está e
o que se conecta"; o índice de lições responde "o que já quebrou aqui". Somar um
banco vetorial criaria uma terceira fonte para manter sincronizada. Se o volume
de lições crescer além de algumas centenas, a decisão deve ser revista com
medição — não por preferência.

## 6.1 Memória direcional: onde atuar antes de ler arquivo

O mesmo raciocínio da lição (conhecimento que muda comportamento) vale para
**onde mexer**. `.harness/knowledge/` é o mapa direcional do alvo, gerado por
`ai ops knowledge build` a **0 crédito** (lê o grafo AST + pastas + specs e
lições existentes):

```
.harness/knowledge/
├── index.json        → [ { area, arquivos, termos, arquivo } ]
├── flows/<area>.md   → entrada → camadas → arquivos-âncora → testes
└── hotspots.md       → o que já quebrou (lições) + nós do grafo
```

O `KnowledgeRouter` escolhe o fluxo pelo **mesmo** score lexical do
`LessonRetriever` (arquivo em comum + termo de domínio + vocabulário) e o
`ContextAssembler` injeta o recorte (≤ 800 tok) **antes** do modelo decidir
onde ler. `graphify explain`/`affected` (≤ 400 tok) complementam com
"quem consome". O `AGENTS.md`/`instructions.md` passa a entrar **filtrado**
por seção relevante (`filterRelevantSections`): o guia inteiro ia no prompt
(8.687 de 12.267 chars = 71%).

Regra que permanece: se o knowledge não existe ou não case, o bloco é vazio e
a etapa segue como antes — otimização, nunca dependência. `ai ops knowledge
check` reprova índice ausente/vazio/link quebrado (`check:knowledge-router`).

### Medir antes de otimizar (o número que sustenta a frente)

`ai ops cost --kiro` lê o `metering_usage` real e agora agrupa **por demanda**
(o id sai do título da sessão) e aceita `--demanda <id>`:

```bash
ai ops cost --kiro              # total, etapa, modelo, demanda, dia
ai ops cost --kiro --demanda 71354
```

Medido no /IN: **4.718 de 5.440 créditos (87%) em `nao-atribuido`/`auto`** — o
chat sem agente de etapa. A 71354 sozinha: 414,74 créditos, 100% em `auto`.
Por isso `ai ops kiro check-agents` é gate: toda etapa precisa de agente com
modelo próprio (nunca `auto`) e o orquestrador precisa delegar (`subagent`).

## 7. Limites declarados

- A lição **não** substitui teste: ela aponta o teste que impede a repetição.
- `promote` **nunca** edita regra sozinho — sugere o diff e espera humano.
- Lição sem prevenção fica `incompleta` e o `ai ops lessons audit` reprova.
