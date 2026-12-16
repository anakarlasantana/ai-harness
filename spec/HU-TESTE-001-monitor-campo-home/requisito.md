---
id: "HU-TESTE-001"
titulo: "HU de teste — monitor do harness (campus como home)"
tipo: User Story
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: HU de teste local (sem Azure DevOps) para exercitar ai spec review / ai verify audit
estado: skeleton
---

## História

Como mantenedor do harness, quero uma HU de teste local (card fake) que exercite o fluxo
de auditoria do harness (`ai spec review`, `ai verify audit --plan`), para validar a esteira
sem depender do Azure DevOps.

## Contexto

- HU de teste criada no proprio `ai-harness` (sem card no ADO).
- `card.json` em `qa-harness/auditorias/HU-TESTE-001/card.json`.
- Cobre a MON-002 (home = campus; rotas antigas apagadas).

## Regras de negocio

- RN-1: `GET /` serve o campus; `/campus` idem.
- RN-2: `/api/tests` e `/api/traces/:id` foram apagados (404).
- RN-3: `npm run check` verde.

## Critérios de aceite

- **CA-1** — When abro `/`, the system shall mostrar o campus interativo (nao o HTML antigo).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-2** — When abro `/campus`, the system shall mostrar o mesmo campus.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-3** — When peco `/api/tests` ou `/api/traces/:id`, the system shall responder 404.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-4** — When rodo `npm run check`, the system shall manter os checks verdes.
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- Publicar no Azure DevOps.

## Histórico

- 2026-12-16: HU de teste criada localmente para exercitar a esteira.
