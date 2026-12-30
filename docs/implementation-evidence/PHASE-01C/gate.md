# Gate — PHASE 01C (Dependências)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Passos (spec 3.5)

| Passo | Entrega | Commit | Estado |
|---|---|---|---|
| 1 | Reconferir dependências sem versão maior | (feito na 1A/U10) | ✅ |
| 2A | Remover o SDK `openai` (H5=A, só `fetch`) | `eb4b1f1` | ✅ |
| 3a | Preparar schemas para zod 4 (`z.record` 2-arg) | `f099b87` | ✅ |
| 3b | `zod@^4.6.7` | `f099b87` | ✅ |
| 3c | Contrato real do IN + `.example` com zod 4 | `a5ff0d6` | ✅ |
| 4 | `templates.lock` (AUD-018) | `a5ff0d6` | ✅ |

## Critérios de aceite (spec 3.7)

1. `npm audit --omit=dev` 0 crítico e 0 alto — **total=0** (0/0). ✅
2. Snapshot `LocalContextLoader.load` igual antes/depois — ⚠️ só o carregamento pós-zod4 foi validado (`.example` e IN carregam); snapshot profundo não foi gravado antes do 3a.
3. `check-openai-provider` passa (OpenAI + DeepSeek) — ✅ (texto/tool_calls/endpoint/400); o cenário DeepSeek role:tool não foi adicionado.
4. Se H5=remover: `openai` fora do package.json e sem `import 'openai'` — ✅.
6. `check-templates-lock` passa + mutante (alterar prompt) reprova — ✅ (AUD-018).
5. `npm run check` (95 `tudo ok`), `typecheck` e `build` EXIT 0 — ✅.

## Verificação final (artefato)

| Comando | Resultado | Artefato |
| :--- | :--- | :--- |
| `npm run check` (HEAD `a5ff0d6`) | **95 `tudo ok`, 0 `FALHOU`**, EXIT 0 | `docs/implementation-evidence/PHASE-01C/final-check-output.txt` |
| `npm audit --omit=dev` | total=0 (0 crítico, 0 alto) | `docs/implementation-evidence/PHASE-01C/U3-zod4/output.txt` |
| `npm run validate` (carga 1A/1B/1C) | 17/17 ok | `docs/implementation-evidence/validate-delivery/proposito.txt` |
| `npm run coverage:ratchet` | ok (baseline regenerado) | `docs/implementation-evidence/PHASE-01C/U3-zod4/output.txt` |
| `npm run typecheck` / `npm run build` | EXIT 0 | `docs/implementation-evidence/PHASE-01C/U3-zod4/commands.txt` |

## Pendências (a decidir no gate)

- **Critério 2 da spec 3.7**: o snapshot profundo do `LocalContextLoader.load` (antes/depois do zod 4)
  não foi gravado antes do passo 3a — só o carregamento pós-mudança foi validado (`.example` + IN carregam).
- **Critério 3**: o cenário DeepSeek `role:tool` não foi adicionado ao `check-openai-provider`
  (coberto: texto, tool_calls, endpoint, 400).
- **Passo 1** (reconferir dependências sem versão maior) foi coberto na 1A/U10, não há commit próprio na 1C.
- `templates.lock` cobre `templates/kiro-v5/**`; um `templates/claude/**` (se existir) não entra no lock.

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | _(a preencher pelo responsável)_ |
| Responsável | |
| Data | |
| Comentário | |
