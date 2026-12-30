# PHASE-01C passo 3c — contrato do alvo no schema (critério 2)

## O que ficou faltando na primeira rodada
O critério 2 da spec 3.7 pedia o snapshot do `LocalContextLoader.load` **antes e depois**
do zod 4. O passo 3a já tinha sido commitado quando isso foi lembrado, então não havia
o "antes" gravado. A pendência era: comparar de fato o objeto resolvido nas duas versões.

## Como o "antes" foi fechado (zod 3 × zod 4, sem tocar no repo)
- `zod@3.25.76` instalado em `/tmp/zod3` (fora do repo, `--no-save`, não entra no
  `package-lock.json`).
- cópia isolada: `dist/` + `node_modules/zod` (3.25.76) em `/tmp/zod3-run`.
- o MESMO script (`/tmp/cmp-zod-context.mjs`) carrega `LocalContextLoader.load` em cada
  árvore, com as fixtures reais: `.harness/context.json.example` e o
  `.harness/context.json` do IN (copiados para pastas temporárias).
- resultado: os dois snapshots são **idênticos** — mesmo sha256
  `22fde9b6…b8073` (55156 bytes cada), ver `hashes.txt`. O conteúdo do snapshot
  **não** é versionado: ele contém o contrato real do alvo (dados do IN).
- fixture sintética com TODOS os `.default` aninhados (`defaults-fixture.json`):
  `defaults-zod3.json` × `defaults-zod4.json` **idênticos** (sha256 `f8cb199f…56bad`) — `fastCheck` (enabled=false,
  repos={}, maxSeconds=120, gates=[]), `docLinks` (scan=[AGENTS.md], ignore=[],
  ignorePrefixes padrão, alsoResolveIn=[], ignoreRefs=[]), `flow` (mode=off + globs).

## O que fica como contrato permanente
`scripts/check-context-schema.mjs` (novo, ligado ao `check:all`):
- `.example` carrega inteiro (provider/stages/verification/e2e/audit/flow);
- contrato real do IN carrega no schema atual (skip quando o alvo não existe na máquina);
- os defaults aninhados valem (se algum default mudar, reprova);
- campo desconhecido não aparece resolvido (o schema é o contrato).
Mutação negativa: `maxSeconds` 120 → 60 reprova (`default fastCheck ... — maxSeconds:60`).

## Observação
O "antes" foi reproduzido por comparação com zod 3 instalado à parte, não por um snapshot
gravado antes do commit. É a mesma prova (mesmas fixtures, mesmo código, duas versões do
zod), e é a que dá para fazer agora; o snapshot original não existe.
