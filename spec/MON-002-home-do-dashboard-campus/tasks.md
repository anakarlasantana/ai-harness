# Tasks — MON-002

- [x] **T-1 · `/` = campus** (CA-1) — `dashboard-server.ts`: bloco `url === '/'` serve
  `CAMPUS_HTML`; atualizar o comentario das rotas no topo.
- [x] **T-2 · apagar a tela antiga** (CA-1, CA-3) — remover `const HTML` (:133-299) e o
  codigo que so ela usava: handler `GET /api/tests` (:99-106) e `GET /api/traces/:id`
  (:111-123); tirar `memory.load` se ficar orfao no arquivo.
- [x] **T-3 · `/campus` + fonte intactos** (CA-2, CA-4) — confirmar `/campus`, `/events`,
  `/api/events`, `/api/traces` seguem iguais.
- [x] **T-4 · check** (CA-1..CA-5) — `check-agent-event.mjs`: `GET /` = campus (e sem
  `id="tests"`); `GET /api/tests` 404; `GET /api/traces/:id` 404; mantem o resto.
- [x] **T-5 · docs** (CA-5) — README, `docs/verificacao-e-testes.md`, `docs/glossario.md`,
  nota no `design.md` §8 da MON-001.
- [x] **T-6 · validacao** — `npm run build && npm run typecheck && npm run check` (EXIT 0);
  `ops dashboard` -> `/` mostra o campus.

## Ordem
T-1 -> T-2 -> T-4 -> T-5 -> T-6; T-3 conferencia de regressao.
