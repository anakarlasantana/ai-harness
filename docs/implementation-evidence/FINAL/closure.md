# Encerramento da evolução agentic — 31/12/2026

> **Veredito: APROVADA COM RESSALVAS** — implementação e testes encerrados com
> ressalvas explícitas e diagnosticadas (abaixo). Decisão do responsável: Ana Karla
> Santana, 31/12/2026.

## 1. O que foi entregue

| Fase | Estado | Evidência |
| :--- | :--- | :--- |
| PHASE-00 .. PHASE-06 | `PASSED` | `IMPLEMENTATION_PROGRESS.md` §2 e §5 |
| FINAL-VALIDATION | `PASSED` (veredito com ressalvas) | `final-report.md`, este documento |
| Carga da expansão (fases 2–6) | `npm run validate:expansion` — **43/43 ok, 0 falha** | `expansion-validation/validate-expansion.txt` |
| 6.3 modelo real — **teste completo** | S1 (1 tarefa), S3 (5 tarefas, 2 independentes, `--parallel 2`) e S6 (falha→retry) com **deepseek** e prompt cheio: 5/5 `done`, `allFinal`, 29 requests / 160 255 tokens in | `expansion-validation/r1-real-model-complete.md` |
| Jornada e2e do loop agentic | `check-agentic-journey` (13 ok, no `check:all`) | `expansion-validation/notes.md` |
| 6.3 autonomia (determinístico) | 9 capacidades provadas | `autonomy.md` |
| 6.4 benchmark real | **parcial** (classe simples, 2× por fluxo) | `benchmark/real-simples-2x.md` |

Suíte: **134 `tudo ok`**, 0 falha (`npm run check`); `check:mutation` 8/8;
`check:security-bypass` (20 barreiras); `coverage:ratchet` ok.

## 2. Ressalvas explícitas e diagnosticadas

| # | Ressalva | Diagnóstico | Como fechar |
| :--- | :--- | :--- | :--- |
| R2 | **6.4 parcial** — simples 2× medido; **média/complexa: overhead medido (fake-cline, 0 token)**, real (tokens) não | simples: equivalência de diff; novo ~3,5× latência e ~5× tokens in. Multi-repo **implementado** (repo por tarefa no plano + driver `--repos/--bases`); overhead 0 token: **média 70154** novo 19,9 s / 10 arq / 10 chamadas (antigo 0,7 s / 1 chamada), **complexa 71356** novo 42,8 s / 13 arq / 13 chamadas (antigo 1,5 s / 1). Real (deepseek) da média/complexa em andamento (`benchmark/multi-repo-e-overhead.md`) | rodar o real 2×/fluxo (média em andamento), depois complexa |
| R6 | Amostra do 6.4 = 1 demanda × 1 classe; tokens reais só na simples | `usage` do Cline lido no `run_result` (não estimado) | rodar média/complexa (R2) |

### Fechada depois do encerramento (31/12/2026)

- **R4 — H7 (`agents.limits`)**: ✅ **fechada** — H7 respondida (defaults **D8** +
  override no contrato) e **aplicada no fluxo**: `ai run start` lê `agents.limits`
  (`limitsOf`) — `maxAttemptsPerTask` vira `maxAttempts` do grafo, `maxParallel` é o
  teto padrão do TaskRunner quando `--parallel` não é dado, e os limites vão para o
  `run.json`. (`src/agents/Limits.ts`; `check-run-cli` +2 asserts; mutação.)
- **R5 — `ai run` × `tasks.md` do IN**: ✅ **fechada** — o repo por tarefa vem do
  cabeçalho de seção (`PlanTask.repo` → `planToGraph` → `task.repos`) e o
  `planToGraphRepos` do `run start` passa a usá-lo (antes: escopo/declarados).
  (`check-run-cli` +1 assert; mutação.)
- **R3 — `CliAgentRuntime`**: ✅ **fechada** — o T-SBX-03 (SSO do `kiro-cli` no bwrap)
  foi **descartado** (teste de um provedor específico; o harness é genérico —
  `docs/arquitetura.md` §8). O runtime virou **`CliAgentRuntime` genérico**: executa o
  CLI que o alvo declara em `agents.cli` (`cline`, `kiro-cli`, `claude`, `codex`…),
  com `--runner cli` em `ai run step`/`ai build code` (`--runner cline` segue alias).
  `check-agent-runtimes` 12 ok (argv/placeholders, `cline-json`, timeout, sem
  `agents.cli` → indisponível) + mutação. Ver `expansion-validation/r3-cli-agent-runtime.md`.
- **R1 — 6.3 com modelo real**: ✅ **fechada** pelo teste **completo** com deepseek
  (prompt cheio, templates padrão): **S1** (1 tarefa — 4–5 iterações, **6 tool calls
  reais** com `repo_map`/`tools_search`), **S3** (5 tarefas, 2 independentes,
  `--parallel 2` — **5/5 `done`**, `allFinal`, 29 requests, 160 255 tokens in / 9 234
  out), **S6** (falha forçada → `blocked` com `attempts=2`; a `done` não reexecuta).
  Dois bugs corrigidos no caminho: (1) `McpManager.start()` com 0 servidores MCP
  descartava as tools nativas → `tools: 0` → DSML em texto; (2) `stripToolArtifacts`
  deixava tag DSML órfã. Ver `expansion-validation/r1-real-model-complete.md`.

| # | Ressalva | Diagnóstico | Como fechar |
| :--- | :--- | :--- | :--- |
| R7 | **`Supervisor` não é instanciado em nenhum fluxo de CLI** (achado do teste S1/S3/S6) | `--supervisor auto` grava a flag no `run.json` e a triagem diz `complex`, mas não existe `new Supervisor(` em `src/` — as decisões (propor plano, delegar, replan) só são provadas por check (`check-supervisor`, `check-triage`). Em S6 o **retry** acontece; o **replanejamento** não | ligar o Supervisor no `ai run step` (proposta de plano com o modelo) |

Riscos residuais aceitos por escrito (H2/H6/H13) seguem em `residual-risks.md`
(credencial do Kiro no `agent-cli`, loopback até o proxy, lançador recomendado,
`mcp.json` global fora do contrato).

## 3. O que NÃO ficou pendente

- Onboarding: `docs/como-configurar-um-repositorio.md` atualizado com a seção
  `security.*` (sandbox/failMode/commands/credentials/trustedBinaries), MCP
  deny-by-default e o gate de onboarding.
- Carga de testes: `npm run validate:expansion` (fases 2–6 + transversais) e
  `check-agentic-journey` (loop e2e determinístico, no `check:all`).
- Dois gaps do loop expostos pela jornada e corrigidos: `TaskRunner` grava
  `evidence` no `done`; `ai run step` grava `consolidated.json` (allFinal).

## 4. Próximos passos (fora do escopo desta entrega)

1. 6.4 médio/complexo com driver multi-repo (overhead com `--fake-cline` já medido
   na simples: antigo ~9,0 s/1 chamada × novo ~3,4 s/4 chamadas, 0 token).
2. 6.3 com modelo real (R1).
3. Fluxo completo no alvo IN (spec → plan → code → verify → qa/review → ship com
   aprovação humana).
4. `CliAgentRuntime` (R3) e H7 (R4).
