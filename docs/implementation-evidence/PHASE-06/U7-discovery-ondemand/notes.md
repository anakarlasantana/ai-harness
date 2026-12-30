# PHASE-06 U7 — descoberta sob demanda (OPT-01)

## Entregue
- `src/tools/ToolExecutor.ts`: `indexFor(grant)` (índice compacto: nome + descrição
  curta, SEM o schema) e `expand(id)` (esquema completo de uma ferramenta; id com
  ou sem servidor — resolve por nome único).
- `scripts/check-tool-discovery-ondemand.mjs` (6 ok) ligado ao `check:all`.

## OPT-01
Catálogo com 200 ferramentas: o índice é bem menor que o catálogo completo (sem
`inputSchema`); o esquema completo só entra ao expandir (após `tools.search`).

## Pendência honesta
O *tool search* nativo do provedor (bandeira `toolSearch.native`) não foi ligado —
a expansão sob demanda está no `ToolExecutor`; a ligação ao loop do Orchestrator
fica para a próxima rodada.
