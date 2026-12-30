# Riscos residuais — FINAL

> Aceite do responsável: ver `IMPLEMENTATION_PROGRESS.md` (H7, H9) e o chat ("eu autoriso,
pode seguir em ordem com a indicacao", 30/12/2026).

| # | Risco residual | Origem | Aceite / motivo |
| :--- | :--- | :--- | :--- |
| 1 | Credencial do Kiro dentro do `agent-cli` | H2 (PHASE-01B) | aceito com risco registrado (H2) |
| 2 | Loopback do host nos perfis com rede, até o proxy | H2 | aceito com risco registrado |
| 3 | Usuário abrindo o provedor fora do lançador | H6 | aceito (lançador é recomendado) |
| 4 | `mcp.json` global do Kiro fora do contrato | H13 | versão fixada (`@playwright/mcp@0.0.88`) |
| 5 | `CliAgentRuntime` não entregue (T-SBX-03: SSO real do Kiro no bwrap é HIPÓTESE) | PHASE-01B U4 | registrado como não entregue (critério 8) |
| 6 | AUD-002 (TTY via `script(1)`) permanece `@legacy` fora do sandbox | AUD-002 | parcial (dentro do sandbox a assinatura é recusada) |
| 7 | AUD-022 (autorização do chat do IN) | AUD-022 | decisão do responsável |
| 8 | H7 — valores padrão de `agents.limits` usando valores de fixture | H7 | não respondida; decisão para antes do uso em produção |
| 9 | `check:mutation` não fecha (pré-condição do workspace audit verde); 8/8 mutações reprovam mas falta `resultado-ct.json`/`card.json`/repo | PHASE-00 gate | pendência registrada desde a Fase 0 |
| 10 | `toolSearch.native`, `HistoryCompactor`, `ModelRouter` não plugados ao loop real do `Orchestrator` | PHASE-05-06 | testados por unidade; ligação pendente |
