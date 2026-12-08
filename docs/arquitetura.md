# Arquitetura do ai-harness

O harness é o **compilador de confiança**: recebe intenção e produz artefatos
verificáveis. Ele não decide *o que* construir — decide *como* garantir que o
agente acerte, e o que impede o mesmo erro de voltar.

## Princípio central: a pirâmide da confiança

De Lauren Tan ("All Code Is Slop (Except Mine)", AI Engineer CODE 2026, 2:02):

```
1. código determinístico            API · arquitetura · refactor · lint
                                    tipos · compiladores · testes      ← MAIS FORTE
2. verificação em runtime/formal    rodar o produto, observar
3. prosa                            regras · skills · AGENTS.md        ← MAIS FRACO
```

> "Turn a correction into a **deterministic check** instead of another line in
> AGENTS.md." (2:58)

**Consequência para o código deste repositório:** toda correção de agente deve
virar artefato da camada 1, nunca uma linha a mais de prosa. É por isso que
`LessonPromoter` existe e por isso `ProseAuditor` mede a dívida de prosa.

## Fluxo

```
requisito (spec)  →  contexto mínimo (graphify)  →  plano
achado (rework/QA) →  lição + prevenção          →  check executável
lição promovida    →  LessonPromoter             →  teste | lint | guard | tipo
```

## Componentes

| Módulo | Papel | Camada da pirâmide |
| :--- | :--- | :--- |
| `context/GraphQuery` + `GraphContext` | subgrafo focado antes de ler arquivo (~300 tokens vs ~1.600) | 1 (código como entrada) |
| `context/LocalContextLoader` | contrato `.harness/context.json` — o repositório é o sistema de registro | 1 |
| `memory/LessonStore` + `LessonRetriever` | memória episódica e semântica, com teto por prompt | 1 |
| `memory/LessonPromoter` | lição → artefato executável (`promote`) | 1 |
| `context/ProseAuditor` | regra em prosa → regra de lint (`audit-prose`) | 1 |
| `context/AgentAllocator` | agente + modelo por etapa, **com trava de qualidade** | custo |
| `spec/KiroSpec` + `DemandContext` | lê a spec do Kiro e o tipo de demanda do ADO | 1 |
| `engine/QALoop` + `E2ERunner` | verificação executada, não opinada | 2 |
| `spec/HumanApproval` | gate humano (TTY); agente e CI recusados | guardrail |

## Trava de qualidade

Economia de crédito só vale onde a verificação sustenta:

- etapa de **julgamento** (`spec`, `plan`, `review`, `rework`, `ship`,
  `constraints`, `design`) **nunca** desce para `fast`;
- enquanto houver lição `incompleta` (sem prevenção), `code` **não** usa o modelo
  mais barato.

> "If your inner coding loop produces slop, then automating that loop just
> produces more slop, and you need to throw more and more and more tokens at the
> problem." — Tan, 15:32

## Genericidade

O harness **não conhece** o alvo. Nenhum nome de modelo, framework ou container
vive no `src/`: tudo vem do `.harness/context.json` do alvo. O mesmo binário serve
Kiro, OpenAI ou Claude — o que muda é o contrato.

Um caminho de fallback apontando para a máquina de quem escreveu o harness seria
uma falha de genericidade: em outra máquina o prompt sairia sem persona e sem
regra, em silêncio. Por isso a resolução de templates falha de forma explícita.

## Guardrails

- Aprovação de spec e plano é humana (TTY). `HARNESS_AGENT`, `CLINE_*` e `CI` são
  recusados de propósito.
- O agente não edita `AGENTS.md`, `.clinerules/**` nem o próprio contrato para
  fazer gate passar. Regra que o agente edita não é regra.
- `promote` e `--to-repo` geram artefato; nada é aplicado sem `--emit`.

## Referências

- Lauren Tan, *All Code Is Slop (Except Mine)* — AI Engineer CODE, 11/nov/2026.
- OpenAI, *Harness engineering* — "repository knowledge is the system of record".
- Anthropic, *Building effective agents* — ACI, poka-yoke, padrões simples.
- Anthropic, *Effective context engineering* — contexto como recurso finito.
- Shinn et al., *Reflexion*; Zhao et al., *ExpeL* — memória episódica e por recorrência.
- Google SRE, cap. 15 — postmortem exige action item verificável.
