# ADR 0003 — A auditoria de uma demanda em um só lugar

- **Estado:** aceito
- **Data:** 2026-12-10
- **Decisores:** mantenedor do `ai-harness` + squad SIN
- **Relaciona:** ADR 0001 (plano), ADR 0002 (custo e pacote vivo)

---

## 1. Contexto — duas pastas que divergiram

A auditoria vivia em dois lugares ao mesmo tempo:

```
.harness/audit/<ID>/        ← o harness trabalha (lê, escreve, mede)
        │  --pacote copia
        ▼
qa-harness/pacotes/<ID>/    ← o time lê
```

O mantenedor perguntou qual era o correto. A resposta medida foi: **a fonte
(`.harness/audit/`) estava à frente do entregável**. Enquanto a fonte da 71354
tinha **8 prints**, o pacote em `qa-harness/pacotes/71354/` tinha **3** — gerado
antes das evidências de permissão. O entregável parecia pronto e contava uma
história antiga.

Dois problemas de fundo:

| Problema | Consequência |
| :--- | :--- |
| `.harness/` é memória do agente e **não entra no git** (`AGENTS.md §6`) | a auditoria real não era versionada; o que versionava era a cópia |
| dois donos para o mesmo conteúdo | divergência silenciosa; ninguém sabe qual é "o" laudo |

## 2. Decisão

**Um lugar só:** `qa-harness/auditorias/<ID>/`.

```
qa-harness/auditorias/<ID>/
├── plano-testes.md          # fonte (lida do spec, gravada com --materialize)
├── impacto.md
├── laudo.md                 # rodada corrente
├── resumo-card.md
├── resultado-ct.json        # resultado real por caso
├── achados.json
├── rodadas.json             # histórico das rodadas
├── execucoes.log
├── evidencias/              # capturas + inspecao.md
└── pacote/                  # o entregável do time, DENTRO da auditoria
    ├── LEIA-ME.md
    ├── evidencias-<ID>.html
    ├── prints/
    └── documentos/
```

- O caminho é declarado em `audit.auditDir.dir` (default
  `qa-harness/auditorias/{id}`).
- O pacote é declarado em `audit.package.dir` com `{audit}` (default
  `{audit}/pacote`).
- `.harness/state/<ID>.md` **permanece** no `.harness`: é estado do agente
  (o que ficou, o que fazer agora), não documento da demanda.

## 3. Migração — explícita, conferida, nunca destrutiva

`ai verify audit <ID> --migrar-auditoria`:

1. copia `.harness/audit/<ID>/` para o destino;
2. copia `qa-harness/pacotes/<ID>/` para `<destino>/pacote/`;
3. **conta os arquivos** de origem e destino e aborta se a cópia perdeu algo;
4. grava `MIGRACAO.md` no destino e `MIGRADO.md` nas pastas antigas;
5. só remove as antigas com `--limpar-legado`, explícito.

O harness, ao encontrar auditoria no lugar antigo, **avisa** e continua usando —
migrar é ato humano, não efeito colateral de rodar a auditoria.

## 4. Consequências

### Positivas

- Uma pergunta, uma resposta: "onde está a auditoria da 71354?" → uma pasta.
- O que o time versiona é a auditoria real, não uma cópia que envelhece.
- `--auditar` grava fonte e pacote no mesmo lugar, na mesma rodada.

### Negativas / custos aceitos

- **Muda o caminho** de quem já apontava para `.harness/audit/` (scripts locais,
  hábitos). O aviso do passo 5 e o `MIGRACAO.md` cobrem a transição.
- O pacote fica **aninhado** (`<ID>/pacote/`), então enviar "só o pacote" para
  o time exige zipar essa subpasta.

## 5. Verificação

| Afirmação | Check |
| :--- | :--- |
| a auditoria nasce no lugar único | `check-audit-dir.mjs` |
| a migração não perde arquivo | `check-audit-dir.mjs` |
| o pacote é gerado dentro da auditoria | `check-qa-package.mjs` |
| o legado é avisado, não apagado | `check-audit-dir.mjs` |

## 6. Referências

- ADR 0001 — plano de teste nasce com a spec
- ADR 0002 — custo por etapa e pacote vivo
- `AGENTS.md §6` — artefato de IA não entra no git (`.harness/`)
