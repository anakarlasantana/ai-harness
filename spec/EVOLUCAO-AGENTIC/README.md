# Evolução do Agentic Harness — portal da expansão

Pasta de referência da evolução do `ai-harness` rumo a um runtime de agentes
independente de provedor (Supervisor + Security Core + isolamento). Aqui fica a
documentação **do que foi implementado e de como** — auditoria, decisões, plano
de arquitetura, as specs por fase, o **progresso** e o **encerramento**.

## Ordem de leitura (da evidência ao plano)

1. **`01-auditoria/`** — os 23 achados da auditoria que motivaram a evolução.
2. **`02-validacao/`** — as 12 decisões validadas e as perguntas H1–H14.
3. **`03-plano/`** — o plano de arquitetura de destino (camadas, diagramas).
4. **`fases/`** — as specs de implementação, na ordem do roadmap:
   `PHASE-00` → `PHASE-01A/B/C` → `PHASE-02` → `PHASE-03` → `PHASE-04` →
   `PHASE-05-06` → `FINAL-VALIDATION`.
5. **`IMPLEMENTATION_PROGRESS.md`** (nesta pasta) — o **acompanhamento vivo**:
   estado das etapas, gates aprovados, perguntas H, desvios e riscos.
6. **`../../docs/implementation-evidence/`** — a evidência de execução por unidade
   (`<ETAPA>/<unidade>/`), o `FINAL/` (relatório, matriz de segurança, autonomia,
   benchmark) e o **`FINAL/closure.md`** (encerramento + ressalvas).

## Onde está o quê

| Preciso de | Vá para |
| :--- | :--- |
| a especificação central | [`IMPLEMENTATION_MASTER_SPEC.md`](IMPLEMENTATION_MASTER_SPEC.md) |
| estado/etapas/gates/perguntas H/desvios | [`IMPLEMENTATION_PROGRESS.md`](IMPLEMENTATION_PROGRESS.md) |
| encerramento e ressalvas (R1–R7) | [`../../docs/implementation-evidence/FINAL/closure.md`](../../docs/implementation-evidence/FINAL/closure.md) |
| relatório final (6.1–6.5) | [`../../docs/implementation-evidence/FINAL/final-report.md`](../../docs/implementation-evidence/FINAL/final-report.md) |
| riscos residuais | [`../../docs/implementation-evidence/FINAL/residual-risks.md`](../../docs/implementation-evidence/FINAL/residual-risks.md) |
| matriz de segurança | [`../../docs/implementation-evidence/FINAL/security-matrix.md`](../../docs/implementation-evidence/FINAL/security-matrix.md) |
| autonomia (6.3) | [`../../docs/implementation-evidence/FINAL/autonomy.md`](../../docs/implementation-evidence/FINAL/autonomy.md) |
| benchmark (6.4) | [`../../docs/implementation-evidence/FINAL/benchmark/`](../../docs/implementation-evidence/FINAL/benchmark/) |
| carga da expansão (`validate:expansion`) | [`../../docs/implementation-evidence/FINAL/expansion-validation/`](../../docs/implementation-evidence/FINAL/expansion-validation/) |
| arquitetura atual + diagrama | [`../../docs/arquitetura.md`](../../docs/arquitetura.md) |
| comandos e termos | [`../../docs/glossario.md`](../../docs/glossario.md) |

## Como revalidar

```bash
npm run check              # a suíte (134 linhas `tudo ok`; inclui check-agentic-journey)
npm run validate:expansion # carga de propósito da expansão (fases 2–6 + transversais)
npm run check:mutation     # 8 mutações num workspace real (fora do check; é lento)
```

## Acompanhamento vivo

`IMPLEMENTATION_PROGRESS.md` fica **nesta pasta** (junto da spec) — é atualizado a
cada unidade implementada. As evidências de execução por unidade continuam em
`docs/implementation-evidence/<ETAPA>/<unidade>/`.
