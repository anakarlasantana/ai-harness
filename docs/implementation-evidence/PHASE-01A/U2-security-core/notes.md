# U2 (PHASE-01A) — notas

## Verificado
- `PolicyStore.loadPolicy` valida o bloco `security` com zod `.strict()`:
  ausência → vazio (0 problema); contrato válido passa; campo desconhecido e
  `argv` vazio reprovam; `failModeFor` default `closed`.
- `Redactor.redact` cobre 8 padrões (sk, ghp, github_pat, jwt, bearer, akia,
  slack, url_secret) e preserva texto comum; `redactSecrets` redige o valor de
  variável marcada.
- `AuditLog.appendAudit` encadeia `prevHash`; `verifyAuditFile` detecta linha
  removida e linha alterada.
- Mutação negativa do Redactor reprova.

## NÃO VERIFICADO
- A integração do `AuditLog`/`Redactor` nos pontos existentes (HarnessHook,
  Orchestrator.trace, CommandGuard) é a U7 — aqui só os componentes nascem.
- A rotação diária (`AAAA-MM-DD.jsonl`) não tem teste explícito de troca de dia
  (o caminho é derivado de `Date`); coberta indiretamente pelo `auditFileFor`.
- O `Redactor` não cobre segredo dividido por quebra de linha nem `%2F` em URL
  (contorno listado na spec 3.6 como casos de teste adicionais; ficam para o
  `check-security-bypass` agregador).
