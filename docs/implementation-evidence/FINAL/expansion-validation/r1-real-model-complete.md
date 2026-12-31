# R1 — 6.3 com modelo real: teste COMPLETO (deepseek, templates padrão) — 31/12/2026

> Depois do disparo de "prompt reduzido" (r1-real-model-deepseek.md), este é o
> teste completo: **prompt cheio** (templates padrão — 28 425 chars), `deepseek-flash`,
> cenários **S1** (1 tarefa), **S3** (5 tarefas, 2 independentes) e **S6** (falha → retry).

## Fixture

`/tmp/r1b/ws`: repo git (`src/base.js`), contrato `{"provider":"openai","repos":{".":{}}}`,
`spec/S1-demo`, `S3-demo`, `S6-demo` (formato de `tarefas.md`).
`HARNESS_PROVIDER=openai`, `HARNESS_BASE_URL=https://api.deepseek.com/v1` (via proxy local
que registra `usage`), `HARNESS_MODEL=deepseek-flash`, chave do `openai-compatible` do Cline.

## Resultados (medidos)

| Cenário | Comando | Resultado |
| :--- | :--- | :--- |
| **S1** (1 tarefa) | `ai run start s1c S1 --supervisor auto --parallel 1` → `ai run step s1c` | T-1 `done`; **iterações=4, toolCalls=6** (`repo_map` + `tools_search` reais); 6 requests (4 do primário com `tools:2` + 2 especialistas sem tools); `allFinal=true` |
| **S3** (5 tarefas, 2 independentes) | `ai run start s3 S3 --supervisor auto --parallel 2` → `ai run step s3` | **5/5 `done`**, `allFinal=true`, evidência por tarefa (1 cada); **29 requests**, **160 255 tokens in / 9 234 out** (153 728 cache hit); iterações=5, toolCalls=7 |
| **S6** (falha → retry) | `run start s6 S6 --parallel 2`; `verifier.commands=['test']` no T-1 (forçado) → `run step s6` | **T-1 `blocked` com attempts=2** (retentou), **T-2 `done` (a1)**; `allFinal=false`; 2º `run step` → **T-2 não reexecuta** (a1) |

## Bugs encontrados e corrigidos neste teste

1. **`McpManager.start()` descartava as tools nativas sem servidor MCP**
   (`src/mcp/McpManager.ts`): com `servers.length === 0` fazia `return []` **antes** de
   publicar `nativeTools` (`repo_map`, `tools_search`). Resultado: request com **`tools: 0`**
   → o deepseek "inventava" a chamada em texto (`</｜｜DSML｜｜ invoke>`) e `toolCalls: 0`.
   **Fix**: `this.tools = [...this.nativeTools]; return this.tools;`.
   **Check**: `check-mcp-runtime` — "sem servidores, tool NATIVA continua no catálogo" (2 ok).
2. **`stripToolArtifacts` deixava tags DSML órfãs** (`src/providers/sanitize-tool-artifacts.ts`):
   só removia bloco com abertura; `</｜｜DSML｜｜ invoke>` (só o fechamento) passava.
   **Fix**: regex para tag de fechamento/abertura órfã + `DSML_OPEN` aceita `/?`.
   **Check**: `check-openai-provider` — 3 ok (fechamento órfão, texto normal intacto, bloco completo).

## Achado aberto (nova ressalva)

- **O `Supervisor` não é instanciado em nenhum fluxo de CLI**: `--supervisor auto` grava a
  flag no `run.json` (e a triagem diz `complex`), mas não existe `new Supervisor(` em
  `src/`. As decisões dele (propor plano, delegar, replan) hoje são provadas por **check**
  (`check-supervisor`, `check-triage`) e não por decisão no `ai run step`. Em S6, o
  "retry" acontece; o **replanejamento** não (não há proposta de plano novo).
