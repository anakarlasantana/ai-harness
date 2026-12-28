# Plano de Testes — OFF-003 (Contextualizacao e planejamento paralelos da spec)

**Título:** Contextualizacao e planejamento paralelos da spec (fan-out no spec/plan)
**Tipo de demanda:** Improvement
**Fontes:** pedido de 28/12/2026 (fase que abre a spec orquestrada e paralela)

## 1. Testabilidade

`ai spec new --card` num workspace `mkdtemp` (card em fixture JSON, sem MCP); `ai spec draft`
com provider FAKE (`HARNESS_PROVIDER=fake`/injeção) medindo a concorrência do fan-out (mesma
base do `check-fanout-orchestrator`); `ai plan draft` idem. Nenhum modelo real é chamado.

## 2. Requisitos consolidados

| ID | Requisito |
| :--- | :--- |
| CA-1 | `spec new --card` anexa briefing+lições+baseline (0 crédito) |
| CA-2 | `spec draft` faz fan-out paralelo dos 3 especialistas com o contexto comum |
| CA-3 | `requisito.md` ganha `## Abordagem` + CA candidatos; `spec review` cobra `prova:` |
| CA-4 | `plan draft` usa a `## Abordagem` e o `estimation-analyst` |
| CA-5 | prompt do orquestrador (Kiro e Cline) tem a regra "pedido novo" |
| CA-6 | docs + `npm run check` verde |

## 3. Casos de teste

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | `spec new --card` anexa o briefing do card (fixture) ao requisito | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-002 | sem `--card`: requisito igual ao de hoje (só mapa direcional) | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-003 | `spec draft` → 3 especialistas em paralelo (maxConcurrent 4 = 1 primário + 3) | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-004 | especialista usa o proprio modelo de `agents.byStage.spec.specialists` | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-005 | `requisito.md` sai com `## Abordagem` e CA candidatos (sem `prova:`) | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-006 | `spec review` reprova CA candidato sem `prova:` | triste | `unit:scripts/check-spec-draft.mjs` |
| CT-007 | mutação: sem `--card` -> briefing ausente no prompt -> reprova | triste | `unit:scripts/check-spec-draft.mjs` |
| CT-008 | `plan draft` recebe a `## Abordagem` e inclui `estimation-analyst` | feliz | `unit:scripts/check-plan-draft.mjs` |
| CT-009 | prompt do orquestrador (Kiro/Cline) contem a regra "pedido novo" | feliz | `unit:scripts/check-spec-draft.mjs` |
| CT-010 | mutaçao: prompt sem a regra -> reprova | triste | `unit:scripts/check-spec-draft.mjs` |

## 4. Limitações

- `n/a caminho:permissao: e CLI local (exit code).`
- `n/a caminho:dado-invalido: card malformado -> fixture = mutaçao (CT-007).`
- `n/a caminho:duplicidade: `spec draft` nao sobrescreve CA existente.`
- `n/a caminho:nao-encontrado: card ausente -> briefing parcial com aviso.`
- `n/a caminho:erro-api: provider FAKE; nenhum modelo real.`
- `n/a tela: sem UI; prova por arquivo + saida de comando.`
- `n/a resposta:variantes-de-resposta: e prosa do prompt (checada por regex).`
