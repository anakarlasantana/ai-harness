# Encerramento da evolução agentic — 31/12/2026

> **Veredito: APROVADA COM RESSALVAS** — implementação e testes encerrados com
> ressalvas explícitas e diagnosticadas (abaixo). Decisão do responsável: Ana Karla
> Santana, 31/12/2026.

## 1. O que foi entregue

| Fase | Estado | Evidência |
| :--- | :--- | :--- |
| PHASE-00 .. PHASE-06 | `PASSED` | `IMPLEMENTATION_PROGRESS.md` §2 e §5 |
| FINAL-VALIDATION | `PASSED` (veredito com ressalvas) | `final-report.md`, este documento |
| Carga da expansão (fases 2–6) | `npm run validate:expansion` — **43/43 ok, 0 falha** | `expansion-validation/validate-expansion.txt` |
| 6.3 modelo real (prompt reduzido) | deepseek respondeu em 3 chamadas / ~6,8 s / 1 iteração | `expansion-validation/r1-real-model-deepseek.md` |
| Jornada e2e do loop agentic | `check-agentic-journey` (13 ok, no `check:all`) | `expansion-validation/notes.md` |
| 6.3 autonomia (determinístico) | 9 capacidades provadas | `autonomy.md` |
| 6.4 benchmark real | **parcial** (classe simples, 2× por fluxo) | `benchmark/real-simples-2x.md` |

Suíte: **134 `tudo ok`**, 0 falha (`npm run check`); `check:mutation` 8/8;
`check:security-bypass` (20 barreiras); `coverage:ratchet` ok.

## 2. Ressalvas explícitas e diagnosticadas

| # | Ressalva | Diagnóstico | Como fechar |
| :--- | :--- | :--- | :--- |
| R1 | **6.3 com modelo real** — medido **com prompt reduzido** (deepseek), escopo limitado | com `templates/kiro-v5` padrão o prompt do `code` é 28 425 chars; com `--templates` mínimo cai **26×** (1 082 chars) e o **deepseek respondeu** o código em **3 chamadas / ~6,8 s / 1 iteração** (`toolCalls=0`, o arquivo não é escrito — plano interno sem ferramenta de arquivo). Ollama local não concluiu (>10 min, CPU). Ver `expansion-validation/r1-real-model-deepseek.md` | cenários S3/S6 com o Supervisor decidindo com modelo real (as decisões do Supervisor são módulos determinísticos; o modelo entra na execução das etapas) |
| R2 | **6.4 parcial** — só a classe **simples** (2 execuções por fluxo) | equivalência de diff (2 arquivos nos dois); fluxo novo ~3,5× latência e ~5× tokens in (antigo 333 s / 9,3 M·in; novo 1153 s / 51,0 M·in). **Média** (70154) e **complexa** (71356) são multi-repo e o driver tem `--repo` único | driver multi-repo; com `--fake-cline` (overhead) seriam segundos e 0 token |
| R3 | **`CliAgentRuntime`** não entregue | T-SBX-03 **BLOCKED**: SSO do Kiro no bwrap → browser auth; read-only → EROFS | runtime `cli-agent` fica para quando o SSO no sandbox for viável |
| R4 | **H7** (limites de `agents.limits`) sem resposta formal | defaults D8 adotados: `maxDepth 2`, `maxParallel 3`, `maxAgentsPerTrace 24`, `maxAttemptsPerTask 2` (`src/agents/Limits.ts`) | formalizar a resposta em H7 |
| R5 | **`ai run` × `tasks.md` do IN** (residual #10) | com `Repo:` no plano funciona (`6743534`); plano sem `Repo:` ainda depende de `repos` declarado | declarar `repos` por tarefa no plano |
| R6 | Amostra do 6.4 = 1 demanda × 1 classe; tokens reais só na simples | `usage` do Cline lido no `run_result` (não estimado) | rodar média/complexa (R2) |

Riscos residuais aceitos por escrito (H2/H6/H13) seguem em `residual-risks.md`
(credencial do Kiro no `agent-cli`, loopback até o proxy, lançador recomendado,
`mcp.json` global fora do contrato).

## 3. O que NÃO ficou pendente

- Onboarding: `docs/como-configurar-um-repositorio.md` atualizado com a seção
  `security.*` (sandbox/failMode/commands/credentials/trustedBinaries), MCP
  deny-by-default e o gate de onboarding.
- Carga de testes: `npm run validate:expansion` (fases 2–6 + transversais) e
  `check-agentic-journey` (loop e2e determinístico, no `check:all`).
- Dois gaps do loop expostos pela jornada e corrigidos: `TaskRunner` grava
  `evidence` no `done`; `ai run step` grava `consolidated.json` (allFinal).

## 4. Próximos passos (fora do escopo desta entrega)

1. 6.4 médio/complexo com driver multi-repo (overhead com `--fake-cline` já medido
   na simples: antigo ~9,0 s/1 chamada × novo ~3,4 s/4 chamadas, 0 token).
2. 6.3 com modelo real (R1).
3. Fluxo completo no alvo IN (spec → plan → code → verify → qa/review → ship com
   aprovação humana).
4. `CliAgentRuntime` (R3) e H7 (R4).
