# Relatório final — FINAL-VALIDATION

> Veredito: **APROVADA COM RESSALVAS** — critério 6.5 (o benchmark real 6.4 não foi medido).

## Medido

| Item | Resultado | Comando / fonte |
| :--- | :--- | :--- |
| Typecheck | EXIT 0 | `npm run typecheck` (30/12/2026) |
| Build | EXIT 0 | `npm run build` |
| Suíte | **129 `tudo ok`, 0 FALHOU** | `npm run check` (`PHASE-06/final-check-output.txt`) |
| Segurança (contorno) | tudo ok (20 barreiras + SEC-PAR) | `npm run check:security-bypass` (`security-bypass.txt`) |
| Cobertura | catraca ok (11 módulos sem regressão) | `coverage:ratchet` (`coverage-ratchet.txt`) |
| Dependências | `npm audit --omit=dev` total=0 | `PHASE-01C` |
| Mutação | **tudo ok** (8/8 mutações reprovam) | `mutation.txt` |
| Benchmark sintético | S1–S6 seq × par (Δ registrado, inclusive negativo) | `PHASE-06/U9-benchmark/`, `benchmark/parallel-report.md` |
| Matriz de segurança | 23 audit achados mapeados (antes × depois) | `security-matrix.md` |
| Autonomia | 9 capacidades provadas (determinístico) | `autonomy.md` |
| Riscos residuais | 10 itens | `residual-risks.md` |

## Hipótese (não medido)

- **Benchmark real (D11/H9) — PARCIAL (31/12/2026)**: a classe **simples** foi medida
  com 2 execuções por fluxo (demanda 71354, base `a99163d70`, Cline+deepseek) — ver
  `benchmark/real-simples-2x.md`. Faltam as classes **média** e **complexa**
  (2 demandas/classe) e o driver ainda não cobre multi-repo. Números (medidos):
  antigo 333 s / +72-6 / 1 chamada / 9,3 M in; novo 1153 s / +72-6 / 6 chamadas /
  51,0 M in (run 1) — mesmo diff, piora ~3,5× em latência e ~5× em tokens in.
  O resto do benchmark real segue `não medido`.
- Execução com **modelo real** no Supervisor (custo) — não rodada.
- Provedores externos (Kiro/OpenAI/Claude reais) — checados com fakes; uma execução real
  curta não foi rodada.
- `ai ops umbrella check` / `ai ops doctor` no IN — não reexecutados nesta rodada.

## Limitação

- O "antes" da matriz de segurança é o relatório de auditoria (`2906edb`), não uma
  reexecução contra worktree de `2906edb`.
- Amostra sintética (latência de 5 ms) não representa custo real.
- H7 (valores padrão de `agents.limits`) não respondida; limites usados são de fixture.

## Critério 6.5 (para o veredito)

**Todos os itens abaixo são os requisitos de `APROVADA`:**
- [x] 6.1 — críticos e altos resolvidos ou aceitos por escrito (ver `security-matrix.md`; AUD-002 parcial; residuais aceitos).
- [x] 6.2 — sem falha (typecheck/build/check/security-bypass/coverage/mutation ok).
- [x] Sem regressão crítica (129 `tudo ok`; `ai build` preservado).
- [x] Arquitetura implementada conforme specs; desvios registrados e aprovados.
- [x] 6.3 — autonomia provada (determinístico).
- [ ] 6.4 — benchmark real **parcial**: classe simples ✅ (2 execuções, `benchmark/real-simples-2x.md`);
  média e complexa **não medidos** + piora de custo/latência sem ganho → `APROVADA COM RESSALVAS`.

### Veredito indicado

`APROVADA COM RESSALVAS` — no estado atual, o benchmark real (6.4) é **parcial**
(classe simples com 2 execuções: equivalência de diff, piora ~3,5× latência e ~5×
tokens in no novo; média/complexa não medidos) e a execução com modelo real (6.3)
não foi rodada. O restante (6.1, 6.2 completo — mutation ok, 6.3 determinístico) está
com evidência.

## Decisão (responsável)

| Campo | Valor |
| :--- | :--- |
| Veredito | **APROVADA COM RESSALVAS** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Autorizado no chat ("eu autoriso, pode seguir em ordem com a indicacao"; "resolva as pendencias e finalize por completo"). 6.1/6.2 completos (131 `tudo ok`, mutation ok, security-bypass ok, coverage ok), 6.3 determinístico, 6.4 benchmark real não medido (H9 autorizada, sem seleção de demandas); veredito APROVADA COM RESSALVAS pela spec 6.5. |
