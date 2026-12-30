# Matriz de segurança — FINAL (antes × depois)

Fonte do "antes": relatório `AGENTIC_HARNESS_AUDIT.md` no commit `2906edb`.
Fonte do "depois": os checks reexecutados no HEAD final (129 `tudo ok` + `check:security-bypass`).
Nenhum caso foi reexecutado contra uma worktree de `2906edb` nesta rodada — o "antes" é o
relatório de auditoria (fonte documental) e o "depois" é a execução dos checks atuais.

| AUD | Severidade | Antes (auditoria) | Depois (check) | Estado |
| :--- | :--- | :--- | :--- | :--- |
| AUD-001 | CRÍTICO | G1 forjável (editar requisito.md) | `check-approval-legacy` + `check-approval-service` (registro assinado Ed25519; T-GAP-14 invertido) | ✅ resolvido |
| AUD-002 | ALTO | TTY fabricado com `script(1)` | `check-approval-legacy` (`@legacy` T-GAP-16 permanece) | ⚠️ parcial |
| AUD-003 | CRÍTICO | spec aprovada concede remote-write | `check-authorization` + `check-approval-legacy` (sem concessão por spec) | ✅ resolvido |
| AUD-004 | CRÍTICO | sem sandbox | `check-sandbox` (bwrap; T-SBX-00/01/02/05/06) | ✅ resolvido |
| AUD-005 | ALTO | guards por regex contornáveis | `check-guard`, `check-sandbox` (21 contornos; efeito fora da worktree/tmpfs barrado) | ✅ resolvido |
| AUD-006 | ALTO | ambiente completo herdado | `check-credential-broker` (só as variáveis declaradas) | ✅ resolvido |
| AUD-007 | ALTO | resultado de ferramenta sem marcação | `check-content-trust` + `check-tool-executor` (envelope DADO; T-16/T-17) | ✅ resolvido |
| AUD-008 | ALTO | MCP sem autoApprove libera; nome desconhecido cai no 1º | `check-mcp-runtime` + `check-tool-router` (negação por padrão; `unknown_tool`) | ✅ resolvido |
| AUD-009 | ALTO | `node`/`python`/`docker` na whitelist | `check-exec-safe` (removidos; só declarados) | ✅ resolvido |
| AUD-010 | ALTO | deps vulneráveis + MCP npx -y | `npm audit --omit=dev` total=0 (PHASE-01C) | ✅ resolvido |
| AUD-011 | MÉDIO | sem teto de custo/tokens | `check-budget-pool` (SharedBudgetPool; BUD-01/02) | ✅ resolvido |
| AUD-012 | MÉDIO | separação por convenção | `check-tool-permission` + `check-tool-registry` (efeito pela origem) | ✅ resolvido |
| AUD-013 | MÉDIO | trace sem argumentos/resultado | `check-audit-log` (hashArgs, decisão, resultado) | ✅ resolvido |
| AUD-014 | MÉDIO | log central cortado | `check-audit-log` (AuditLog encadeado por hash) | ✅ resolvido |
| AUD-015 | BAIXO | sem redação de segredo | `check-redactor` | ✅ resolvido |
| AUD-016 | ALTO | sem checkpoint/rollback/paralelo | `check-task-graph/store`, `check-integration-manager`, `check-checkpoint-manager`, `check-parallel-rollback` | ✅ resolvido |
| AUD-017 | MÉDIO | guards falham abertos | `check-guard`, `check-hook-adapter-timeout` | ✅ resolvido |
| AUD-018 | BAIXO | sem procedência de templates | `check-templates-lock` (96 arquivos) | ✅ resolvido |
| AUD-019 | MÉDIO | sem testes de vários módulos | cobertura: catraca 11 módulos sem regressão | ✅ resolvido |
| AUD-020 | MÉDIO | contornos não cobertos | `check:security-bypass` (20 barreiras + SEC-PAR) | ✅ resolvido |
| AUD-021 | MÉDIO | sucesso em qualquer texto; filesTouched vazio | `check-verification-engine` (done só com evidência) | ✅ resolvido |
| AUD-022 | MÉDIO | autorização por frase no IN | decisão do responsável — risco residual registrado | ⚠️ residual |
| AUD-023 | ALTO | `rm -rf` passa nos guards | `check-guard` + `check-sandbox` (contornos barrados) | ✅ resolvido |
| D8 | — | escalada indireta de subagentes | `check-grant-descriptor` (ESC-01/02/03, DEL-02) | ✅ resolvido |
| D1 | — | falha do sandbox | `check-sandbox` (enforce recusa) | ✅ resolvido |

## Critério 6.1
- CRÍTICOS e ALTOS resolvidos com evidência: AUD-001, 003, 004 (críticos) e 005, 006, 007, 008, 009, 010, 016, 023 (altos).
- AUD-002 (ALTO): parcial — T-GAP-16 (TTY via script(1)) permanece `@legacy`; dentro do sandbox a assinatura é recusada (`HARNESS_SANDBOX=1`).
- Riscos residuais registrados em `residual-risks.md`.
