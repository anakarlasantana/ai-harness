# Relatório final — FINAL-VALIDATION

> Veredito: **(a preencher pelo responsável)** — `APROVADA` | `APROVADA COM RESSALVAS` | `REPROVADA`.

## Medido

| Item | Resultado | Comando / fonte |
| :--- | :--- | :--- |
| Typecheck | EXIT 0 | `npm run typecheck` (30/12/2026) |
| Build | EXIT 0 | `npm run build` |
| Suíte | **129 `tudo ok`, 0 FALHOU** | `npm run check` (`PHASE-06/final-check-output.txt`) |
| Segurança (contorno) | tudo ok (20 barreiras + SEC-PAR) | `npm run check:security-bypass` (`security-bypass.txt`) |
| Cobertura | catraca ok (11 módulos sem regressão) | `coverage:ratchet` (`coverage-ratchet.txt`) |
| Dependências | `npm audit --omit=dev` total=0 | `PHASE-01C` |
| Mutação | 8/8 mutações reprovam; pré-condição do workspace audit verde falha | `mutation.txt` |
| Benchmark sintético | S1–S6 seq × par (Δ registrado, inclusive negativo) | `PHASE-06/U9-benchmark/`, `benchmark/parallel-report.md` |
| Matriz de segurança | 23 audit achados mapeados (antes × depois) | `security-matrix.md` |
| Autonomia | 9 capacidades provadas (determinístico) | `autonomy.md` |
| Riscos residuais | 10 itens | `residual-risks.md` |

## Hipótese (não medido)

- **Benchmark real (D11/H9)**: H9 diz "benchmark real autorizado" (30/12/2026), mas a
  seleção das demandas reais (2 por classe) e a anonimização **não foram executadas**
  nesta rodada — o benchmark real é `não medido`.
- Execução com **modelo real** no Supervisor (custo) — não rodada.
- Provedores externos (Kiro/OpenAI/Claude reais) — checados com fakes; uma execução real
  curta não foi rodada.
- `ai ops umbrella check` / `ai ops doctor` no IN — não reexecutados nesta rodada.

## Limitação

- O "antes" da matriz de segurança é o relatório de auditoria (`2906edb`), não uma
  reexecução contra worktree de `2906edb`.
- `check:mutation` (pré-condição) e `check:mutation` 8/8 sem o gate verde.
- Amostra sintética (latência de 5 ms) não representa custo real.
- H7 (valores padrão de `agents.limits`) não respondida; limites usados são de fixture.

## Critério 6.5 (para o veredito)

**Todos os itens abaixo são os requisitos de `APROVADA`:**
- [x] 6.1 — críticos e altos resolvidos ou aceitos por escrito (ver `security-matrix.md`; AUD-002 parcial; residuais aceitos).
- [x] 6.2 — sem falha (typecheck/build/check/security-bypass/coverage ok). ⚠️ `check:mutation` pré-condição (pendência da Fase 0).
- [x] Sem regressão crítica (129 `tudo ok`; `ai build` preservado).
- [x] Arquitetura implementada conforme specs; desvios registrados e aprovados.
- [x] 6.3 — autonomia provada (determinístico).
- [ ] 6.4 — benchmark **real** não medido (H9) → critério `APROVADA COM RESSALVAS`.

### Veredito indicado

`APROVADA COM RESSALVAS` — no estado atual, o benchmark real (6.4) e a execução com
modelo real (6.3) não foram medidos, e `check:mutation` não fecha. O restante (6.1,
6.2 sem mutation, 6.3 determinístico) está com evidência.

## Decisão (responsável)

| Campo | Valor |
| :--- | :--- |
| Veredito | _(a preencher)_ |
| Responsável | |
| Data | |
| Comentário | |
