# Design — AUD-010: persona por area do diff

- `src/context/AgentRouter.ts` (novo): `routePersona(stage, files, rules)`, `renderRouting`.
- `src/context/LocalContextLoader.ts`: `agents.routing: z.array(z.record().any()).optional()`.
- `src/cli/command-registry.ts`: em `runStage`, `routed = routePersona(stage, task.filesChanged, rules)`;
  `model = routed.model ?? modelBase`; `persona = routed.agent ?? stagePersona(stage)`;
  log da decisao (`renderRouting`).
- `scripts/check-agent-router.mjs` (novo, 5 asserts + mutacao).
