# Gate — PHASE 01C (Dependências)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Passos (spec 3.5)

| Passo | Entrega | Commit | Estado |
|---|---|---|---|
| 1 | Reconferir dependências sem versão maior | (na 1A/U10) + `U1-recheck-deps` | ✅ |
| 2A | Remover o SDK `openai` (H5=A, só `fetch`) | `eb4b1f1` | ✅ |
| 3a | Preparar schemas para zod 4 (`z.record` 2-arg) | `f099b87` | ✅ |
| 3b | `zod@^4.6.7` | `f099b87` | ✅ |
| 3c | Contrato real do IN + `.example` com zod 4 | `a5ff0d6` + `U3c-context-schema` | ✅ |
| 4 | `templates.lock` (AUD-018) — **`templates/**` inteiro** | `a5ff0d6` + lock estendido | ✅ |

## Critérios de aceite (spec 3.7)

1. `npm audit --omit=dev` 0 crítico e 0 alto — **total=0** (0/0). ✅
2. Snapshot `LocalContextLoader.load` igual antes/depois — ✅ **fechado**: comparação real
   zod 3.25.76 × zod 4.6.7 nas mesmas fixtures (`.example`, IN, fixture sintética com todos
   os `.default`): objeto resolvido **idêntico byte a byte** (mesmos sha256 em
   `U3c-context-schema/hashes.txt`). Check permanente: `check-context-schema`.
3. `check-openai-provider` passa (OpenAI + DeepSeek) — ✅ **fechado**: cenário DeepSeek
   `role:tool` com âncora (`assistant.tool_calls` + `tool_call_id`) adicionado — 3 `ok`
   novos; mutante que remove o `tool_calls` do assistant reprova.
4. Se H5=remover: `openai` fora do package.json e sem `import 'openai'` — ✅.
6. `check-templates-lock` passa + mutante (alterar prompt) reprova — ✅ (AUD-018) e agora
   cobre **`templates/**` inteiro** (96 arquivos: kiro-v5 88 + audit 5 + spec 1 + projeto-harness 2).
5. `npm run check` (**96 `tudo ok`**), `typecheck` e `build` EXIT 0 — ✅.

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` | **96 `tudo ok`, 0 `FALHOU`**, EXIT 0 | `docs/implementation-evidence/PHASE-01C/final-check-output.txt` |
| `npm audit --omit=dev` | total=0 (0 crítico, 0 alto) | `docs/implementation-evidence/PHASE-01C/U1-recheck-deps/commands.txt` |
| `npm run validate` (carga 1A/1B/1C) | 17/17 ok | `docs/implementation-evidence/validate-delivery/proposito.txt` |
| `npm run coverage:ratchet` | ok (baseline regenerado) | `docs/implementation-evidence/PHASE-01C/U3-zod4/output.txt` |
| `npm run typecheck` / `npm run build` | EXIT 0 | `docs/implementation-evidence/PHASE-01C/U3-zod4/commands.txt` |
| zod 3 × zod 4 (`LocalContextLoader.load`) | idênticos (sha256 iguais) | `docs/implementation-evidence/PHASE-01C/U3c-context-schema/hashes.txt` |
| `check-context-schema` + mutante | 9 ok; mutante reprova | `docs/implementation-evidence/PHASE-01C/U3c-context-schema/mutants.txt` |
| `check-templates-lock` estendido + mutante | 96 arquivos; mutante em `templates/spec` reprova | `docs/implementation-evidence/PHASE-01C/U3c-context-schema/mutants.txt` |
| `check-openai-provider` (DeepSeek role:tool) | 3 ok novos; mutante reprova | `docs/implementation-evidence/PHASE-01C/U3c-context-schema/mutants.txt` |

## Pendências para etapas futuras (não bloqueiam a 1C)

- `npm outdated` acima da faixa (versão maior, não aplicada de propósito no passo 1):
  `commander` 12→15, `dotenv` 16→18, `typescript` 5→7, `@types/node` 22→26.
- `templates.lock`: atualizar o lock no mesmo commit que alterar qualquer arquivo de
  `templates/**` (regra do AUD-018).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 30/12/2026 |
| Comentário | Aprovada no chat ("provo, pode seguir para a proxima fase"). Todos os 6 critérios da spec 3.7 fechados; 96 `tudo ok`, 0 `FALHOU`; 3 mutantes reprovam (check-context-schema, check-templates-lock, check-openai-provider). |
