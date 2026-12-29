# U7 (PHASE-01A) — notas

## Verificado
- `Orchestrator.executeOne` agora registra cada chamada de ferramenta na trilha
  de auditoria (via `opts.audit` injetado): `toolId`, hash dos args (`hashArgs`),
  decisão (`allow`/`deny`), tamanho do resultado e persona.
- `runStage` (command-registry) injeta `audit = appendAudit(project, …)`.
- `hashArgs` é determinístico e NÃO vaza o valor (só o hash de 16 hex).
- `check-audit-log` continua verificando a cadeia (íntegra / removida / alterada).

## NÃO VERIFICADO
- A reconstrução COMPLETA de "uma execução com 3 ferramentas a partir do log"
  (critério 8 da 3.7) depende da U3 (MCP policy) para ter as 3 ferramentas
  passando pelo executeOne; fica como aceite do gate da fase, não desta unidade.
- O `CommandGuard.logGuardVerdict → AuditLog` NÃO foi integrado (a integração
  exigiria o project no guard, e o ponto decisivo do AUD-014/015 fica para a U6
  failMode ou como aceite do gate).
- A redação no `trace.thought`/`HarnessHook.error` (AUD-015) fica acoplada à
  integração dos pontos de spawn (U3/U5/U8) que usam o `Redactor`.
