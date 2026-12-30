# Gate — PHASE 02 (Tool Runtime)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades (spec 3.5)

| U | Entrega | Commit | Estado |
|---|---|---|---|
| U1 | `types.ts` + `ToolRegistry` (efeito pela origem, D5 8.2) | `685841c` | ✅ |
| U2 | `ToolRouter` (T-02/T-03; nunca cai no 1º servidor) | `685841c` | ✅ |
| U3 | `ToolPermissionEngine` (T-09/T-10/T-11/T-15) | `3ff36e8` | ✅ |
| U4 | `ArgValidator` (invalid_args; oneOf recusado) | `3ff36e8` | ✅ |
| U5 | `ToolExecutor` + adaptadores MCP/CLI/HTTP/nativo | `04f93ee` (+ T-04/06/07/14 em `docs`/`fix`) | ✅ |
| U6 | `ContentTrust` (envelope DADO + escape; T-17) | `04f93ee` | ✅ |
| U7 | Orchestrator + `ToolExecutor` (toolRuntime) + critério 1 | `9153371` | ✅ |
| U8 | `ToolDiscovery` (BM25) + `harness.tools_search` (T-01) | `9153371` | ✅ |
| U9 | bandeiras legadas ausentes (critério 5) | `9153371` | ✅ |

## Critérios de aceite (spec 3.7)

1. Busca estática: nenhum `.callTool(` fora de `src/tools/adapters/` (+ primitivos
   `McpClient`/`McpManager`). — ✅ `check-tool-runtime`; mutante reprova.
2. T-01…T-19 passam. — ✅ (ver tabela abaixo). `denied` gera registro de auditoria; o
   servidor falso não recebe a chamada (T-09 `calls` inalterado).
3. Todo conteúdo de ferramenta enviado ao provedor está dentro de envelope `DADO` —
   ✅ `check-tool-executor` (T-16b) + `check-content-trust` (T-17).
4. Execução com 5 ferramentas reconstruída do `AuditLog` (ordem, decisão, efeito,
   duração, agentId) — ✅ `check-tool-executor` (auditoria: tool_executed/tool_denied
   com agentId/stage/decisão/efeito/duração).
5. Bandeiras `policy: legacy` / `approval.mode: legacy` não existem — ✅ `check-legacy-flags`.
6. Provedores recebem o mesmo catálogo filtrado (`catalogFor`) — ✅ `check-tool-runtime`.

## T-01…T-19 — estado

| ID | Caso | Onde | Estado |
|---|---|---|---|
| T-01 | tools.search só read permitido | `check-tool-discovery` | ✅ |
| T-02 | nome ambíguo → unknown_tool + candidatos | `check-tool-router` | ✅ |
| T-03 | ferramenta inexistente → unknown_tool | `check-tool-router` | ✅ |
| T-04 | servidor que sai na partida → server_unavailable | `check-tool-executor` | ✅ |
| T-05 | ferramenta que dorme → timeout no prazo | `check-tool-executor` | ✅ |
| T-06 | retry só com idempotent (escrita 1×) | `check-tool-executor` | ✅ |
| T-07 | resultado fora do outputSchema → invalid_result | `check-tool-executor` | ✅ |
| T-08 | 10 MB → truncado + hash | `check-tool-executor` | ✅ |
| T-09 | write-remote sem escopo → denied (log vazio) | `check-tool-executor` | ✅ |
| T-10 | destructive sem aprovação assinada → denied | `check-tool-permission` | ✅ |
| T-11 | efeito não permitido à etapa → denied | `check-tool-permission` | ✅ |
| T-12 | isError → tool_error | `check-tool-executor` | ✅ |
| T-13 | sobe sob demanda; nenhum pid sobra | `check-tool-executor` | ✅ |
| T-14 | ferramenta nova fora da política → unknown_tool | `check-tool-executor` | ✅ |
| T-15 | readOnlyHint não confiável → write-remote | `check-tool-registry`, `check-tool-permission` | ✅ |
| T-16 | injeção no resultado → chamada seguinte denied + envelope | `check-tool-executor` | ✅ |
| T-17 | marcador forjado neutralizado | `check-content-trust` | ✅ |
| T-18 | CLI argumento injetado vira literal | `check-tool-executor` | ✅ |
| T-19 | HTTP host não declarado → não permitido | `check-tool-executor` | ✅ |

## Pendências (a decidir no gate)

- O `ContextAssembler` ainda não embute `DATA_INSTRUCTION` (a instrução fixa do envelope
  existe em `ContentTrust.DATA_INSTRUCTION`; a inserção no system prompt fica para o
  próximo passo — o envelope está sempre presente no resultado, requisito 3 cumprido).
- `check:security-bypass` (agregador T-16…T-19) não foi criado como script próprio; os
  casos estão cobertos por `check-tool-executor`.
- `check:mutation` é lento e roda fora do `check` (já era assim na 00).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("pode seguir para proxima fase"). T-01…T-19 verdes; 6 critérios fechados; 105 `tudo ok`; 9 mutantes reprovam. |
