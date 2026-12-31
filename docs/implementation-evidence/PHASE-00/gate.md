# Gate — PHASE 00 (Baseline)

> Processo: o agente preenche a evidência por critério; a decisão `PASSED`/`FAILED`
> é **só do responsável** (terminal). O agente não aprova o próprio gate.

## Critérios de aceite (spec 3.7) — conferidos um a um

### 1. Os fakes rodam sem rede e sem credencial
- **Evidência:** `check-fakes.mjs` passa (24 `ok`, exit 0), usando `FakeProvider`, `FakeMcpServer` (processo stdio real local), `FakeKiroCli`, `FakeHttpLlm`, tudo em `mktemp -d` com `HOME`/`PATH` mínimos.
- Artefato: `docs/implementation-evidence/PHASE-00/U1-fakes/output.txt`.

### 2. `runStageForTest` com `FakeProvider` executa `review` e `code` e grava trace/cost/status
- **Evidência:** `check-session-deps.mjs` — `runStageForTest` com `FakeProvider` grava `status`, `executionTrace` e `cost` na tarefa (11 `ok`, exit 0).
- Artefato: `docs/implementation-evidence/PHASE-00/U2-session-deps/output.txt`.

### 3. Check estático: nenhuma flag/env/contrato escolhe o `FakeProvider`
- **Evidência:** `check-session-deps.mjs` (bloco estático) — a injeção é SÓ por código (`deps.providerFactory`); nenhuma variável/flag/contrato ativa o dublê.
- Artefato: `docs/implementation-evidence/PHASE-00/U2-session-deps/output.txt`.

### 4. Os 13 checks novos passam, cada um com um mutante que o reprova
- **Evidência:** 13 checks (fakes, session-deps, orchestrator-core, retry-policy, exec-safe, mcp-runtime, execution-memory, qa-loop, openai-provider, claude-provider, kiro-provider, context-assembler, endpoint-resolver, hook-adapter-timeout, approval-legacy) — total 15 checks novos, todos verdes. Mutações negativas registradas: U1 4/4, U2 1/1, U3 6/6, U4 5/5, U5 1/1 (catraca), U6 2/2.
- Artefatos: `docs/implementation-evidence/PHASE-00/<unidade>/mutants.txt`.

### 5. Comportamento `@legacy` fixado por asserção `legacy(...)`
- **Evidência:** `check-exec-safe` (3), `check-mcp-runtime` (2), `check-orchestrator-core` (1), `check-kiro-provider` (1), `check-context-assembler` (1), `check-hook-adapter-timeout` (2), `check-approval-legacy` (3) — 13 asserções `legacy(...)`.
- Artefatos: os `output.txt` de cada unidade listam as linhas `legacy <achado>`.

### 6. `coverage-baseline.json` existe + catraca reprova queda
- **Evidência:** `docs/implementation-evidence/PHASE-00/coverage-baseline.json` (11 módulos-alvo da seção 3.2). `check-coverage-ratchet.mjs` passa; mutante (esvaziar um check) reprova (COV-02).
- Artefato: `docs/implementation-evidence/PHASE-00/U5-coverage/mutants.txt`.

### 7. Delegação a `harness-<etapa>` grava janela; ID excluído vira `sem-id`
- **Evidência:** `check-kiro-usage.mjs` ampliado — delegação grava `appendStageWindow`; `demandaDe(excludeIds)` vira `sem-id`. 2 mutantes reprovam.
- Artefato: `docs/implementation-evidence/PHASE-00/U6-cost-attribution/output.txt`.

### 8. `baseline.md` com mediana/p90 de S1–S6 + `npm audit`/`npm ls`
- **Evidência:** `docs/implementation-evidence/PHASE-00/baseline.md` (S1–S6 × 5 execuções; `npm audit --omit=dev` total=4: low=1, high=2, critical=1; `npm ls` diretas).
- A seção de **demandas reais** está PENDENTE (H9 adiada para a FINAL-VALIDATION).

### 9. `npm run check`, `typecheck` e `build` EXIT 0
- **Evidência:** `npm run check` → **87 `tudo ok`, exit 0**; `npm run typecheck` e `npm run build` exit 0 (confirmado a cada unidade e no pre-commit).

## Critérios do gate (spec 3.10)

- [x] Critérios 1–9 de 3.7 conferidos (evidência acima).
- [x] Nenhum check existente alterado (só `check-kiro-usage` ampliado na U6; demais intocados).
- [x] H8 respondida (`c8` devDependency).
- [x] H9 registrada como pendente para a FINAL (não bloqueia este gate).
- [ ] Aprovação humana registrada no `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md` (responsável).

## Pendência registrada (NÃO bloqueia o julgamento da Fase 0, mas deve constar)

- **`check:mutation` (harness) NÃO VALIDADO.** Bloqueado por defeito pré-existente:
  o `scripts/check-mutation.mjs` aponta para `IN/.harness/audit/59076` (formato
  que o gate de auditoria atual **rejeita** — exige `--migrar-auditoria` para o
  formato centralizado `qa-harness/auditorias/`), e não resolve o repo da demanda.
  Consequência: a pré-condição "workspace verde" falha e as 8 mutações M1–M8 não
  chegam a ser avaliadas. Fora do escopo da Fase 0 (que não toca o `check-mutation.mjs`).
  - Evidência: saída de `npm run check:mutation` (11 falhas, todas "pré-condição").
  - Ação sugerida: corrigir o `check-mutation.mjs` para o local migrado + resolver
    o repo — tarefa independente, não parte da Baseline.

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 29/12/2026 |
| Comentário | Aprovada no chat. O `check:mutation` do harness ficou como pendência fora do escopo (o `check-mutation.mjs` aponta para o local de auditoria migrado). Os 9 critérios de 3.7 e os gates de 3.10 foram conferidos com evidência. |
