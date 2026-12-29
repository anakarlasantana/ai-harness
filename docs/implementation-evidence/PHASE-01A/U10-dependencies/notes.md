# U10 (PHASE-01A) — notas

## Verificado
- `@modelcontextprotocol/sdk` 1.32.2 → 1.32.3 (direta, sem versão maior).
- `cross-spawn` 7.0.6 → 7.1.2 (transitiva, via `overrides`), fecha as
  vulnerabilidades crítica/alta do cross-spawn (Windows).
- `hono` 4.13.17 → 4.13.28 (transitiva), fecha a baixa do hono.
- `npm audit --omit=dev`: **critical=0** (era 1 crítico antes). Sobram 2 high
  (`zod <4.6.6` e `openai` via zod) — pendência da 1C, com prazo (spec 3.7.12).
- `check-mcp-runtime` verde após o bump do SDK (regressão do runtime MCP real).

## NÃO VERIFICADO
- O `zod`/`openai` (2 high restantes) NÃO são tocados aqui: são a 1C (D6 passos 2-3),
  por serem mudança de versão maior. Registrado com prazo.
- O `npm run check` completo roda em background; o resultado final é consolidado
  no gate.
