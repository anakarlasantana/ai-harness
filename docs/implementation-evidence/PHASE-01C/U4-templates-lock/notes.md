# PHASE-01C passo 4 + 3c — notas

## Verificado
- `templates.lock` criado e **estendido a `templates/**`** (96 arquivos: kiro-v5 88 +
  audit 5 + spec 1 + projeto-harness 2) — nenhuma pasta de template fora do lock.
- `check-templates-lock` verde; mutante (alterar prompt sem atualizar o lock) reprova (AUD-018).
  Mutante também reprova em `templates/spec/plano-de-teste.md` (pasta antes fora do lock).
- 3c: `.example` e o `.harness/context.json` do IN carregam com zod 4 (LocalContextLoader.load);
  snapshot zod 3 x zod 4 idêntico (ver `../U3c-context-schema/`).

## FECHADO depois
- Critério 2: comparação zod 3 x zod 4 (mesmas fixtures) em `../U3c-context-schema/`
  — igualdade byte a byte; check permanente `check-context-schema`.
- Carga completa: `npm run check` com os checks novos (ver `../final-check-output.txt`).
