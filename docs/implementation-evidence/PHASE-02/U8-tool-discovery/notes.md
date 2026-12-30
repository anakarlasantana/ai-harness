# PHASE-02 U8 — descoberta mínima

## Entregue
- `src/tools/ToolDiscovery.ts`: BM25 local (sem dependência) sobre id + descrição;
  `search(query, grant, limit)` só considera ferramentas que a concessão permite
  (`globMatch` + `grant.effects`).
- Ferramenta nativa `harness.tools_search` registrada em `createMcpManager`
  (concessão de leitura para a busca: nunca sugere escrita).
- `scripts/check-tool-discovery.mjs` (5 ok) ligado ao `check:all`.

## T-01
`tools.search("comentário card")` com concessão `read` → só ferramentas `read`
permitidas; nenhuma `write-remote` no resultado; busca fora da concessão → vazio.
