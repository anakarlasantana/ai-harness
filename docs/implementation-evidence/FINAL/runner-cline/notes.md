# `--runner cline` no `ai build` (Opção A do 6.4)

## O que mudou
- `src/cli/command-registry.ts` (`runStage` + `CommonFlags` + `addCommon`): flag
  `--runner <stage|cline>` (default `stage`). Com `--runner cline`, a etapa que
  **escreve** (`code`/`simplify`) delega ao Cline CLI via `runClineCli` no diretório
  do alvo, com o escopo do prompt fechado ("não abra arquivos de outros repositórios").
  `review`/`ship` (julgamento) continuam no provider do harness (real, sem ferramenta).
- `src/agents/runtimes/ClineCliRuntime.ts`: lê `usage` (inputTokens/outputTokens/
  cache/totalCost) e `durationMs` do `run_result` do Cline; seam `CLINE_BIN` para o check.
- `scripts/check-runner-cline.mjs` (novo, no `check:all`): 8 ok com um `cline` falso —
  parse de usage/durationMs, o prompt fecha o escopo e traz a orientação, `ai build
  code --runner cline` delega, `review --runner cline` NÃO delega (DRY-RUN stage=review).
- `docs/glossario.md`: linha do `ai build code` (flag `--runner cline`).
- `scripts/bench-real-64.mjs`: driver do 6.4 (antigo × novo, Cline+deepseek, anonimizado
  por hash; sonda worktrees no novo; timeout 180 min).
- `--base <commit>` no driver: faz checkout do commit base (D11 "mesmo commit base" —
  o pai do merge da feature, antes da implementação) no clone temporário do /tmp.
  O IN nunca é tocado (`git clone` para /tmp; verificado o `git status` dos 3 repos).

## Evidência
- `node scripts/check-runner-cline.mjs` → **tudo ok** (8 ok).
- Mutante: `runnerCline = false` → check **reprova** (exit 1).
- `node scripts/check-cli.mjs` → 79 comandos em dia; `check-file-names` ok.
- `npm run build` ok.

## Medição real (30/12)
- `docs/implementation-evidence/FINAL/benchmark/real-simples.md` — 71354 (já implementada,
  então antigo sem diff); novo rodou T-1..T-4 com diffs reais e bateu no timeout do driver.
