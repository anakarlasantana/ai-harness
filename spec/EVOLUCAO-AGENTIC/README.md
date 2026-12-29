# Evolução do Agentic Harness — documentação de governança

Pasta de referência da evolução do `ai-harness` rumo a um runtime de agentes
independente de provedor (Supervisor + Security Core + isolamento). Aqui fica a
documentação **do que foi implementado e de como** — auditória, decisões, plano
de arquitetura e as specs por fase.

## Ordem de leitura (da evidência ao plano)

1. **`01-auditoria/`** — os 23 achados da auditoria que motivaram a evolução.
2. **`02-validacao/`** — as 12 decisões validadas e as perguntas H1–H14.
3. **`03-plano/`** — o plano de arquitetura de destino (camadas, diagramas).
4. **`fases/`** — as specs de implementação, na ordem do roadmap:
   `PHASE-00` → `PHASE-01A/B/C` → `PHASE-02` → `PHASE-03` → `PHASE-04` →
   `PHASE-05-06` → `FINAL-VALIDATION`.

## Especificação central

**`IMPLEMENTATION_MASTER_SPEC.md`** (na raiz desta pasta) reúne as entradas,
define o ciclo `spec → plan → code → verify → qa/review → ship`, a rastreabilidade
dos achados (AUD-001…AUD-023) e os critérios de conclusão de cada etapa.

## Acompanhamento vivo

O estado das etapas, os gates aprovados e as evidências de execução ficam em
**`IMPLEMENTATION_PROGRESS.md`**, na **raiz do repositório** — não aqui, porque é
um artefato atualizado a cada unidade implementada.

As evidências de execução por unidade continuam em
`docs/implementation-evidence/<ETAPA>/<unidade>/`.
