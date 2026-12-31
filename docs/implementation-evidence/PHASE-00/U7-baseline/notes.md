# U7 — notas

## Verificado
- `bench-harness.mjs` rodo os 6 cenários (S1–S6) com `FakeProvider`, 5 execuções
  cada, registrando mediana/p90 de tempo e chamadas ao modelo.
- `baseline.md` com: tabela S1–S6 (tempo mediana/p90, chamadas, agentes), estado
  de `npm audit --omit=dev` (total=4: low=1, high=2, critical=1) e `npm ls`
  (dependências diretas).
- Na Fase 0 (SEM Supervisor), todos os cenários colapsam no mesmo fluxo
  `runStage(code)` com fan-out (3 chamadas ao modelo: primário + 2 especialistas).
  Isso É a linha de base: o número de referência para comparar quando o
  Supervisor (Fase 4) introduzir a decomposição por tarefa.

## NÃO VERIFICADO
- A métrica "tempo por chamada ao modelo" individual não é separada (o
  `FakeProvider` com `delayMs` fixo não expõe esse detalhe por chamada) — fica
  como medida agregada (tempo total).
- As **demandas reais** (H9) ficaram pendentes: não há lista nem anonimização
  definidas. Adiada para a FINAL-VALIDATION. Registrado em `baseline.md` e no
  `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md` (seção 3).
- Assim como na U5, o `npm audit` reporta vulnerabilidades pré-existentes de
  produção (`cross-spawn`, etc.), não introduzidas pela Fase 0.
