# Template — projeto usando o ai-harness

Copie esta pasta para a **raiz** do seu projeto, troque `<RAIZ>` pelo caminho
absoluto do projeto e rode `ai ops umbrella sync --emit`.

1. `context.json` → `.harness/context.json` (o contrato do alvo).
2. `.env` do projeto: `HARNESS_PROVIDER=auto`, `HARNESS_BASE_URL`,
   `HARNESS_API_KEY`, `HARNESS_MODEL` (provider com **tool-calling**).
3. `ai ops umbrella sync --emit` → gera a regra **e** os hooks de sessão.
4. `ai ops umbrella check` → `ai ops doctor` → `ai build code … --dry-run`.

Guia completo: `docs/como-configurar-um-repositorio.md` (no ai-harness).
Hooks de sessão: `docs/hooks-de-sessao.md`.
