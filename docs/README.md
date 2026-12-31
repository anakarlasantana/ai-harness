# Documentação do ai-harness

O harness é a **fábrica**: ele não conhece nenhum produto. O que muda por
serviço está no repositório do serviço (`.harness/context.json` + templates).
Esta pasta explica **como a fábrica pensa** — leia aqui antes de mexer no
código, para não reintroduzir o que já foi decidido.

## A regra que organiza tudo

| Onde | O que fica | Dono |
| :--- | :--- | :--- |
| `src/` (aqui) | **algoritmo**: como medir, comparar, decidir | a fábrica |
| `.harness/context.json` (no alvo) | **política**: o que conta como pronto, quais comandos, quantas rodadas | o serviço |
| `.kiro/hooks/` (no alvo) | **interceptação**: bloquear antes da ação, exigir revisão ao terminar | o runtime do agente |

> Se uma regra de negócio exigir código novo na fábrica, a declaração vazou.
> Se uma decisão de engenharia exigir editar o `src/`, ela não é do serviço.

## Pirâmide da confiança (Lauren Tan, *All Code Is Slop*)

```
1. código determinístico   lint · tipos · testes · contratos   ← MAIS FORTE
2. verificação em runtime  rodar o produto, observar
3. prosa                   regras, skills, AGENTS.md           ← MAIS FRACO
```

**Corolário deste repositório:** toda correção de agente deve virar artefato da
camada 1. Por isso existem `LessonPromoter` (lição → check) e `ProseAuditor`
(dívida de prosa medida).

## Premissa: orientação dos agentes é portão, não prosa

Todo agente (chat Kiro/Cline, umbrella, plano interno, `ai run`) recebe a mesma
**orientação de afunilamento** — fonte única em `src/context/AgentOrientation.ts`:
antes de ler arquivo, `ai ops knowledge show` → `graphify query` → `repo_map` →
`tools_search`. O texto não cita provedor (só capacidades do harness) e é
verificado por `check-agent-orientation` — ninguém pode duplicá-lo de volta.

## Os quatro estágios (e o que cada um exige)

```
1. REQUISITO   card → spec → plano        gate humano (TTY) + DoR de máquina
2. IMPLEMENTAÇÃO  TDD, diff pequeno        prova que falha antes e passa depois
3. VERIFICAÇÃO    determinístico → runtime → julgamento    ← `src/audit/`
4. FECHAMENTO     laudo com portão + lição promovida a check
```

## Onde olhar (mapa)

| Preciso de | Vá para |
| :--- | :--- |
| comandos e termos (fonte única) | [`glossario.md`](glossario.md) |
| o ciclo de auditoria (impacto, plano, evidência, portão, laudo) | [`auditoria.md`](auditoria.md) |
| arquitetura e componentes (**com diagrama visual da arquitetura atual**) | [`arquitetura.md`](arquitetura.md) |
| prontidão e ponta-a-ponta | [`verificacao-e-testes.md`](verificacao-e-testes.md) |
| esteira de requisitos (G1/G2) | [`esteira-de-requisitos.md`](esteira-de-requisitos.md) |
| fluxo de correção (RW) | [`fluxo-de-rework.md`](fluxo-de-rework.md) |
| memória de erros (lições) | [`memoria-de-erros.md`](memoria-de-erros.md) |
| hooks de sessão (o chat aciona o harness — Cline/Kiro/Claude) | [`hooks-de-sessao.md`](hooks-de-sessao.md) |
| **monitoramento e escritório 3D** (possibilidades, arquitetura, comandos, endpoints) | [`monitoramento-e-office.md`](monitoramento-e-office.md) |
| como configurar o harness num repositório (onboarding) | [`como-configurar-um-repositorio.md`](como-configurar-um-repositorio.md) |
| como o alvo declara tudo | `../.harness/context.json.example` |
| **evolução agentic — portal** (auditoria → validação → plano → fases → progresso) | [`../spec/EVOLUCAO-AGENTIC/README.md`](../spec/EVOLUCAO-AGENTIC/README.md) |
| progresso da expansão (etapas, gates, H, desvios) | [`../spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md`](../spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md) |
| encerramento e ressalvas (R1–R7) | [`implementation-evidence/FINAL/closure.md`](implementation-evidence/FINAL/closure.md) |

## Regra de manutenção (para quem edita o código)

1. **Nenhum bloco de trabalho fecha sem atualizar o doc que ele afetou.**
   `npm run check` inclui `check:docs`: comando novo sem linha no glossário
   reprova.
2. **Nada de nome de produto em `src/`** — `check:names` reprova português no
   nome de arquivo e a revisão reprova nome de container, banco ou host de um
   produto específico.
3. **Teste com fixture real quando existir**: os checks de auditoria rodam
   contra um plano, um laudo e 21 capturas de auditoria real. Fixture bonita
   prova que o parser lê fixture bonita.
