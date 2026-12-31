# 6.4 — multi-repo (R2) e overhead por classe — 31/12/2026

## O que faltava (R2)
O 6.4 estava **parcial**: só a classe **simples** (71354, 1 repo). As classes **média**
(70154) e **complexa** (71356) são **multi-repo** (`sin.frontend` + `sin.backend`) e o
contrato do IN separa as tarefas por seção (`## Backend — task 72182 · repo \`sin.backend\``)
— o harness não lia o repo por tarefa e o driver só suportava `--repo` único.

## Duas correções

1. **Repo por tarefa no plano** (`src/spec/TaskPlan.ts`, `src/runtime/PlanToGraph.ts`):
   `parseTaskPlan` passa a ler o `repo \`X\`` do **cabeçalho de seção** e preencher
   `PlanTask.repo`; o `PlanToGraph` usa `[t.repo]` antes do `Repo:` global e do escopo.
   Medido: 70154 → T-1..T-6 `sin.backend`, T-7..T-10 `sin.frontend`; 71356 idem.
2. **Driver multi-repo** (`scripts/bench-real-64.mjs`): `--repos a,b` + `--bases shaA,shaB`
   clonam N repos num workspace temporário (raiz do workspace = cwd), o contrato é copiado
   com `workspaceRoot`/`repos.*.path` reescritos para o clone, e o diff do fluxo antigo
   é **somado** pelos repos (`diffAlvo`).

## Overhead sem modelo (`--fake-cline`, 0 token)

| Classe | Demanda (anon) | Fluxo | latência | arquivos | chamadas |
| :--- | :--- | :--- | ---: | ---: | ---: |
| simples | 71354 (1 repo) | antigo | ~9,0 s | 1 | 1 |
| simples | | novo | ~3,4 s | 4 | 4 |
| **média** | 70154 (2 repos, 10 tarefas) | antigo | 0,7 s | 0 | 1 |
| **média** | | novo | **19,9 s** | **10** | **10** |
| **complexa** | 71356 (2 repos, 13 tarefas) | antigo | 1,5 s | 0 | 1 |
| **complexa** | | novo | **42,8 s** | **13** | **13** |

Leitura: no multi-repo o `antigo` (`ai build code T-1` com escopo «(livre)») não escreve
no repo certo — o fake cai na raiz do workspace; o **novo** distribui as tarefas pelos
repos (worktree por tarefa/repo) e por isso o nº de arquivos = nº de tarefas.

## Real (deepseek via Cline) — média 70154

(dados da execução `--runs 1` em andamento; ver `real-media.md`)
