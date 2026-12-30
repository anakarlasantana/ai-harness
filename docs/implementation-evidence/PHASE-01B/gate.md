# Gate — PHASE 01B (Sandbox e aprovação não forjável)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades

| U | Entrega | Commit | Estado |
|---|---|---|---|
| U1 | ExecutionSandbox + probe (bwrap) | `1aca360` | ✅ |
| U2 | perfis com rede (mcp-net/agent-cli) | `4eed1a2` | ✅ |
| U3 | integrar sandbox no execSafe (enforce) | `c7bac89` | ✅ |
| U5 | ApprovalService Ed25519 (núcleo+gate+CLI+wiring) | `bb0f060`,`12d347b`,`c81f767` | ✅ |
| U6 | reaprovação em lote (`ai spec reapprove --all`) | `c63f773` | ✅ |
| U7 | lançador `ai ops chat-sandbox` + `/api/pending` | `0b92f0a` | ✅ |
| U8 | umbrella avisa `sandbox.chat=required` | `ad2ae09` | ✅ |
| U4 | KiroProvider async no `agent-cli` | — | **BLOCKED** (T-SBX-03: SSO real do Kiro no bwrap é HIPÓTESE, exige o Kiro real; não testável deterministicamente aqui) |

## Critérios de aceite (spec 3.7) — estado

1. G1/G2 só liberam com registro assinado válido — **U5**: CodeGateCheck exige `ApprovalService.verify`; T-GAP-14 invertido. ✅ (G2/plan approve ainda não assina — ver pendências)
2. Frontmatter forjado/TTY fabricado não liberam — **U5**: T-GAP-14 invertido; T-GAP-16 (TTY via `script(1)`) permanece `@legacy`. ⚠️ parcial
3. Revogação tem efeito na próxima verificação — **U5** (APV-07). ✅
4. Sandbox: `exec` isola `$HOME`/`/usr`/fora da worktree, /proc próprio, sem /sys — **U1/U2/U3** (check-sandbox). ✅
5. `mcp-net` alcança 127.0.0.1 (risco H2 provado) / `exec` não — **U2** (T-SBX-06/02b). ✅
6. Delegação/reaprovação — **U6** (APV-11). ✅
7. Lançador + `/api/pending` somente leitura (405) — **U7** (DSH-01/02). ✅
8. `umbrella check` avisa `sandbox.chat: required` sem lançador — **U8**. ✅
9. `check-sandbox/approval-service/approval-legacy/spec/cli/umbrella/pending-endpoint` verdes; `npm run check` 94 `tudo ok`. ✅

## Pendências (a decidir no gate)

- **U4 BLOCKED (T-SBX-03)**: KiroProvider assíncrono no `agent-cli` e o SSO do Kiro dentro do bwrap
  são **[HIPÓTESE]** — exige o Kiro real (`manual assistido`). Não testável deterministicamente.
- **T-SBX-03/04/07/08** e **APV-03/06/08/10** não testados nesta rodada (parciais).
- **U3**: a integração do **MCP** (`McpClient` via bwrap, perfis `mcp-local`/`mcp-net`) não foi feita
  (só o `exec` do `execSafe`); `mode: warn`/`none` não emitem aviso; `git` por subcomando parcial.
- **U5**: `plan approve` (G2) não assina; T-GAP-16 (TTY) permanece `@legacy`.
- **Overlay/`check:security-bypass`** (agregador, fora do check) não criado.
- As 7 specs aprovadas do **IN** (H14) não foram reaprovadas (operação do responsável com a chave dele).
- Mudanças no alvo IN (context.json/mcp.json) já aplicadas na 1A; o Cline do IN não é usado.

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 29/12/2026 |
| Comentário | Aprovada no chat. 7/8 unidades (U4 BLOCKED: T-SBX-03 SSO real no bwrap); `npm run check` 94 `tudo ok`. Pendências registradas (MCP no sandbox, warn/none, plan approve, TTY, MCP bwrap). |
