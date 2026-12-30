# 6.4 — medição real com Cline + deepseek (demanda 71354, simples)

> 30/12/2026 · Cline CLI 3.0.77 · model `deepseek-flash` (openai-compatible, endpoint
> `https://api.deepseek.com/v1`) · Kiro sem quota (reseta 01/01).

## Desenho
- Clone isolado de `sin.frontend` em `/tmp/bench64/repo` (`git clone --no-hardlinks`),
  contrato do IN copiado com `workspaceRoot` e `provider: openai` ajustados.
- `ai run start tr 71354 --supervisor auto` → grafo de **5 tarefas** (triage `complex`,
  supervisor on, `maxParallel: 1`, `repos: ["sin.frontend"]` do `Repo:` do tasks.md).
- `ai run step tr --runner cline --model deepseek-flash --provider openai`
  → cria a worktree da tarefa e delega ao **Cline CLI** (`cline --yolo --json` no worktree).
- Verificação: `VerificationEngine` (diff dentro do escopo).

## Resultado (medido)

| Execução | T-1 | Observação |
|---|---|---|
| 1 (estado inicial) | `done` (1 arquivo, 1 linha em `CapacitiesWithoutProfileCard.spec.ts`, dentro do escopo) | **funcionou** — cline editou no worktree, VerificationEngine aceitou |
| 2 (depois de limpar) | `running` 312 msgs, sem diff | Cline em **loop de exploração** (lia caminhos do IN pelo absoluto, 37 citações) |

Ambas foram interrompidas antes de concluir as 5 tarefas: o Cline explora demais
(300+ mensagens) e levou >5 min por tarefa; a execução 2 foi interrompida por mim.

## O que isso mede (honesto)
- **O caminho novo funciona**: `ai run step --runner cline` delega ao Cline (deepseek),
  o worktree é criado e a tarefa dentro do escopo foi aceita (`done`).
- **Não é a medição do 6.4 completa**: falta 2 demandas/classe × 2 fluxos × 2 execuções,
  métricas de créditos/tokens e a comparação com o fluxo antigo (Kiro sem quota).
- **Observação de qualidade**: o Cline olha o IN (caminho absoluto) em vez do worktree;
  o prompt deveria proibir ler fora da worktree.
