# U6 (PHASE-01B) — notas

## Verificado
- `ai spec reapprove --all --por teste` assinou S1 e S2 (um registro + sig por spec).
- APV-11 automatizado no check-approval-service (lista tem S1 e S2).
- `check-cli` verde (glossário com `ai spec reapprove`, 72 comandos).

## NÃO VERIFICADO
- O caminho TTY real (askDecision) do `reapprove` não é exercitado por check
  (usa-se `--por` nos testes). Sem TTY e sem `--por` o comando recusa (guard).
- As 7 specs aprovadas do IN NÃO foram reaprovadas nesta rodada (H14 = reaprovar;
  a reaprovação no alvo IN é uma operação do responsável com a chave dele).
- Sem `--all`, o `reapprove` apenas mostra sha/critérios e assina (sem confirmação
  interativa uma a uma — a interação por item fica como refinamento).
