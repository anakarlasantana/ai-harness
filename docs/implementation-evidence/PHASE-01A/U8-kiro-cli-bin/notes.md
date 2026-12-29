# U8 (PHASE-01A) — notas

## Verificado
- `KIRO_CLI_BIN` só é aceito se estiver em `security.trustedBinaries.kiro`.
- `KIRO_CLI_BIN` fora da lista → `KiroProvider` lança (recusa).
- Sem `KIRO_CLI_BIN`, segue o PATH (CANDIDATE_BINARIES) — comportamento anterior.
- `check-kiro-provider` verde (U6/U8 + 1 @legacy spawnSync da Fase 0).

## NÃO VERIFICADO
- O `AuditLog` do uso do binário + a marcação `untrustedProvider` que recusa
  relatórios no `review-gate` (spec 3.7.11) não foram implementados aqui: a U8
  entregou a restrição do binário. A marcação/recusa fica como aceite do gate.
