---
id: MON-002
titulo: Home do dashboard = campus interativo; apagar a tela/dados antigos
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: MEDIA
origem: pedido do mantenedor (16/12/2026) - a pagina principal e o monitor interativo; apagar o lixo
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: t-ana.santana@cni.com.br
aprovado_em: 2026-12-16T22:19:00.164Z
aprovado_sha: bf7ef25068706fdf9ce82ad0d34cd65c7d4ba614c82000dd98bccedd64e881a1
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação)"
aprovado_terminal: "true"
aprovado_origem: git-config
---

## História

Como mantenedor do harness, quero que `GET /` sirva o campus interativo (palco + HUD, SSE)
e que a tela antiga (HTML de timeline) e o codigo/rotas que so ela usava sejam apagados,
para que abrir `ai ops dashboard` mostre o monitor vivo — sem dois visores nem codigo morto.

## Contexto (medido em 16/12/2026)

- `dashboard-server.ts`: `GET /` = HTML antigo (`const HTML`, :133-299) e `GET /campus` =
  campus (MON-001). Duas paginas concorrentes.
- `GET /api/tests` (:99-106) e `GET /api/traces/:id` (:111-123) so eram consumidos pelo JS do
  HTML antigo (linha 177 e `showTask`) — codigo morto apos remover a tela.
- `/events`, `/api/events` e `/api/traces` sao a fonte de dados do campus e a prova dos CAs
  da MON-001 (`scripts/check-agent-event.mjs`).
- Nada em `/IN` (`sin.frontend`): o front do monitoramento e o proprio harness.

## Regras de negocio

- RN-1: `GET /` passa a servir `CAMPUS_HTML`; `GET /campus` continua servindo o mesmo campus.
- RN-2: apagar o HTML antigo (`const HTML`) e o codigo que so ele usava (`GET /api/tests`,
  `GET /api/traces/:id`, funcoes JS do HTML; `memory.load` se ficar orfao).
- RN-3: NAO mudam: `/events` (SSE), `/api/events` (replay), `/api/traces` (fallback).
- RN-4: docs atualizados (README, docs/verificacao-e-testes.md, docs/glossario.md) para nao
  citar `GET /api/tests` nem `GET /api/traces/:id`.
- RN-5: nada fora do `ai-harness`; `npm run check` verde.

## Critérios de aceite

- **CA-1** — When `GET /` e requisitado, the system shall servir o campus (text/html com palco + HUD), nao o HTML antigo.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-2** — When `GET /campus` e requisitado, the system shall continuar servindo o campus.
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-3** — When `GET /api/tests` ou `GET /api/traces/:id` e requisitado, the system shall responder 404 (rota apagada).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-4** — When `GET /events`, `/api/events`, `/api/traces` rodam, the system shall manter a fonte de dados intacta (regressao).
  prova: `unit:scripts/check-agent-event.mjs`
- **CA-5** — When `npm run check` roda, the system shall manter os checks verdes (regressao).
  prova: `unit:scripts/check-agent-event.mjs`

## Não-objetivos

- Alterar `sin.frontend` ou qualquer arquivo de `/IN`.
- Remover `/events`, `/api/events`, `/api/traces` (fonte real).
- Novo engine visual ou Vue — o campus estatico (MON-001) permanece.

## Histórico

- 2026-12-16: spec criada — home = campus; apaga a tela antiga e o codigo morto.
- 2026-12-16T22:19:00.164Z — aprovado por Ana Karla Santana <t-ana.santana@cni.com.br> (Notebook, origem git-config); sha bf7ef2506870; avisos aceitos: 5
