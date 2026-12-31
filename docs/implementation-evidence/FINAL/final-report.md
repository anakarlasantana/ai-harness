# Relatório final — FINAL-VALIDATION

> Veredito: **APROVADA COM RESSALVAS** — encerrada em 31/12/2026 com ressalvas explícitas e
> diagnosticadas (ver `closure.md`). Critério 6.5: 6.4 parcial + 6.3 com modelo real não medido.

## Medido

| Item | Resultado | Comando / fonte |
| :--- | :--- | :--- |
| Typecheck | EXIT 0 | `npm run typecheck` (30/12/2026) |
| Build | EXIT 0 | `npm run build` |
| Suíte | **134 `tudo ok`, 0 FALHOU** | `npm run check` (31/12/2026) |
| Carga da expansão (fases 2–6) | veredito consolidado | `npm run validate:expansion` (`expansion-validation/validate-expansion.txt`) |
| Jornada e2e do loop agentic | 13 ok (determinístico, 0 token) | `check-agentic-journey` (`expansion-validation/notes.md`) |
| 6.4 parcial (classe simples, 2×) | equivalência de diff; novo ~3,5× latência e ~5× tokens in | `benchmark/real-simples-2x.md` |
| Overhead sem modelo (`--fake-cline`) | antigo ~9,0 s/1 chamada × novo ~3,4 s/4 chamadas; 0 token | `expansion-validation/local-model-and-overhead.md` |
| 6.3 modelo real — **teste completo** | **S1** 1 tarefa (4–5 iterações, 6 tool calls reais) · **S3** 5 tarefas/2 independentes (5/5 `done`, allFinal, 29 requests, 160 255 tokens in) · **S6** falha→`blocked` a2 + `done` não reexecuta | `expansion-validation/r1-real-model-complete.md` |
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
- **Modelo real (6.3)** — **medido no teste completo (31/12/2026)**: S1 (1 tarefa —
  4–5 iterações, 6 tool calls reais), S3 (5 tarefas, 2 independentes, `--parallel 2` —
  5/5 `done`, `allFinal`, 29 requests, 160 255 tokens in) e S6 (falha forçada →
  `blocked` com `attempts=2`; a `done` não reexecuta) com **deepseek** e prompt cheio —
  ver `expansion-validation/r1-real-model-complete.md`. Achado aberto: o `Supervisor`
  não é instanciado em nenhum fluxo de CLI (**R7** em `closure.md`).
- Provedores externos (Kiro/OpenAI/Claude reais) — checados com fakes; uma execução real
  curta não foi rodada.
- `ai ops umbrella check` / `ai ops doctor` no IN — não reexecutados nesta rodada.

## Limitação

- O "antes" da matriz de segurança é o relatório de auditoria (`2906edb`), não uma
  reexecução contra worktree de `2906edb`.
- Amostra sintética (latência de 5 ms) não representa custo real.
- H7 respondida (defaults D8 + override no contrato) e **aplicada** em `ai run start` (`maxParallel` padrão do TaskRunner, `maxAttemptsPerTask` no grafo, limites no `run.json`).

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
| Data | 31/12/2026 |
| Comentário | **Encerrada com ressalvas explícitas e diagnosticadas** (31/12/2026): 6.1/6.2 ok (134 `tudo ok`, mutation 8/8, security-bypass, coverage), 6.3 determinístico; 6.4 **parcial** (classe simples 2×: equivalência de diff, piora ~3,5× latência e ~5× tokens no novo; média/complexa exigem driver multi-repo); 6.3 com modelo real não medido (Ollama local não concluiu; deepseek tem custo). Ressalvas detalhadas em `closure.md`. |
