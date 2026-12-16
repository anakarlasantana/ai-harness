# Plano de Testes — AUD-009

## 1. Testabilidade

Camada 1: `scripts/check-demand-router.mjs` (unit puro + `--help` do CLI). Zero credito.

## 2. Casos de teste

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | Ticket usa `byDemand.Ticket.code` | feliz | `unit:scripts/check-demand-router.mjs` |
| CT-002 | tipo sem byDemand cai em `byStage` | triste | `unit:scripts/check-demand-router.mjs` |
| CT-003 | sem tipo mantem `byStage` | triste | `unit:scripts/check-demand-router.mjs` |
| CT-004 | `ai build code --demand` existe | feliz | `unit:scripts/check-demand-router.mjs` |
