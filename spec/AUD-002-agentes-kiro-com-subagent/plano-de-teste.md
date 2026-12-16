# Plano de Testes — AUD-002

## 1. Testabilidade

Camada 1: `scripts/check-kiro-agents.mjs` (workspace `mkdtemp` + CLI `dist/index.js`). Zero credito.

## 2. Requisitos consolidados

| ID | Requisito |
| :--- | :--- |
| CA-1 | etapa com specialists tem `subagent` em tools |
| CA-2 | `availableAgents` lista os especialistas da etapa |
| CA-3 | `<persona>.json` existe na raiz de `.kiro/agents/` |
| CA-4 | etapa sem specialists NAO ganha `subagent` |
| CA-5 | check-agents reprova agente de etapa sem `subagent` |
| CA-6 | prompt da etapa cita os especialistas + fan-out |

## 3. Casos de teste

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | spec (3 specialists) tem subagent e availableAgents | feliz | `unit:scripts/check-kiro-agents.mjs` |
| CT-002 | especialista vira `<persona>.json` na raiz | feliz | `unit:scripts/check-kiro-agents.mjs` |
| CT-003 | debrief (sem specialists) nao ganha subagent | triste | `unit:scripts/check-kiro-agents.mjs` |
| CT-004 | mutacao: agente de etapa sem subagent reprova | triste | `unit:scripts/check-kiro-agents.mjs` |

## 4. Limitações

- `n/a tela`: sem UI; prova por check unitario.

