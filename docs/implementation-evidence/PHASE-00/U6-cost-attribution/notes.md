# U6 — notas

## Verificado
- `demandaDe(titulo, excludeIds)` ignora IDs da lista (retorna `undefined`).
- `lerTurnos`/`turnosDeSessao` repassam `excludeIds` do contrato (`cost.excludeIds`).
- Delegação a `harness-<etapa>` (via `executarHook`) grava janela em
  `.harness/audit/windows.json` (que o `atribuirEtapa` consome → `execucao`).
- ID excluído vira `sem-id` (turno fica sem demanda).
- 2 mutações negativas reprovam.

## NÃO VERIFICADO
- A janela por delegação grava `fim == inicio` (instantâneo do evento) — o
  `atribuirEtapa` casa por interseção de intervalo, e a cobertura de um turno
  longo (`tool_result` muito depois do `tool_call`) fica como aprofundamento da
  1A/AuditFanOut, não da Fase 0. Registrado como limitação honesta.
- O reprocessamento retroativo de turnos antigos NÃO acontece (por design: a
  janela só nasce daqui para frente; turnos anteriores seguem `nao-atribuido`).
- `npm audit --omit=dev` (U7) não reexecutado aqui.
