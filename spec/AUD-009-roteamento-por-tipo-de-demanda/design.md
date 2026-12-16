# Design — AUD-009: roteamento por tipo de demanda

- `src/cli/command-registry.ts`: `CommonFlags.demand`; `addCommon` ganha `--demand <tipo>`;
  `runStage` passa `flags.demand` para `resolveStageModel`, `resolveStageEffort` e
  `allocatedForStage`.
- `src/context/resolution.ts`: `resolveStageModel(stage, local, env, cliModel?, demand?)`,
  `allocatedForStage(stage, local, demand|options)`, `resolveStageEffort(stage, local, demand|options)`.
  O `AgentAllocator.allocate(stage, demand)` já tem a precedência `byDemand > byStage`.
- `scripts/check-demand-router.mjs` (novo): prova byDemand > byStage + `--demand` no CLI.
