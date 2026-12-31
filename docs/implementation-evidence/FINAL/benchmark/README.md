# Benchmark — FINAL (6.4)

- `sintetico-parallel.md` — S1–S6 com **3 colunas**: baseline PHASE-00 · Fase 4 (seq,
  `maxParallel=1`) · Fase 5-6 (par, `maxParallel=3`), com o Δ registrado (inclusive
  negativo). Sintético (latência fictícia 5 ms).
- `sintetico-baseline.md` — a linha de base sintética da PHASE-00 (S1–S6).

**Benchmark real (D11/H9): EM ANDAMENTO com Cline (Opção A)** — H9 autorizada em
30/12/2026. O fluxo antigo deixou de ser só-Kiro: `ai build code --runner cline`
(`src/cli/command-registry.ts`, `src/agents/runtimes/ClineCliRuntime.ts`) delega a
etapa que escreve ao Cline CLI com deepseek. Driver: `scripts/bench-real-64.mjs`
(antigo × novo, anonimizado por hash).
- `real-simples.md` — 1ª medição (demanda 71354, já implementada → antigo sem diff;
  novo rodou T-1..T-4 com diffs reais e bateu no timeout do driver).
- `real-simples-base.md` — **medição com o commit base** (`a99163d70`, pai do merge
  da `feature/71354`, antes da implementação): antigo 353 s / 3 arquivos / +92-15;
  novo 2149 s / 3 arquivos / +133-7. O driver clona em `/tmp` (IN intacto).
- `real-simples-2x.md` — **2 execuções por fluxo** (demanda 71354, base `a99163d70`):
  equivalência de diff (2 arquivos nos dois fluxos) + piora explícita do novo
  (~3,5× latência e ~5× tokens in); tokens reais do `usage` do Cline.
- **Estado: PARCIAL** — classe **simples** medida (2 execuções); faltam **média**
  e **complexa** (2 demandas/classe) e o driver não cobre multi-repo ainda.
- O veredito do 6.5 segue `APROVADA COM RESSALVAS` (6.4 parcial + piora de
  custo/latência sem ganho correspondente).
