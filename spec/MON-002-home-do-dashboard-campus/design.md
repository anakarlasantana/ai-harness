# Design — MON-002: home do dashboard = campus interativo; apagar lixo

**Fonte:** `requisito.md` (CAs). **Repo:** `ai-harness` apenas. Sem dep nova; sem tocar `/IN`.

## 0. Mapa atual -> depois

| Rota / codigo | Hoje | Depois |
| :--- | :--- | :--- |
| `GET /` | HTML antigo (`const HTML`, :133-299) | **campus** (`CAMPUS_HTML`) |
| `GET /campus` | campus | igual |
| `GET /api/tests` | handler :99-106 | **apagado** (404) |
| `GET /api/traces/:id` | handler :111-123 | **apagado** (404) |
| `GET /api/traces` | lista (fallback) | igual |
| `GET /events` / `/api/events` | SSE / replay | igual |
| `const HTML` | :133-299 | **apagado** |

## 1. Mudanca em `src/cli/dashboard-server.ts`

- Bloco `url === '/'` (:34-38): `res.end(HTML)` -> `res.end(CAMPUS_HTML)`.
- Apagar a const `HTML` (:133-299) e o codigo que so ela usa:
  - delete o handler `GET /api/tests` (:99-106);
  - delete o handler `GET /api/traces/:id` (:111-123);
  - `memory.load(...)` deixa de ser usado nesse arquivo -> remover o import/uso se orfao
    (o metodo continua em `ExecutionMemory` para outros usos/tests).
- Atualizar o comentario do topo (rotas servidas): listar `/`, `/campus`, `/events`,
  `/api/events`, `/api/traces`.

## 2. Check (`scripts/check-agent-event.mjs`)

- Novo assert `GET /` = 200 text/html com campus (`SQUADS = ['spec','plan','code','qa','audit']`,
  `new EventSource('/events')`) e **sem** o antigo (`id="tests"`).
- Novos asserts: `GET /api/tests` -> 404; `GET /api/traces/:id` -> 404.
- Mantem: `/campus`, `/events`, `/api/events`, `/api/traces` (CA-4).

## 3. Docs
- `README.md` (linha ~176-181): `ai ops dashboard` abre o campus em `/`; API vira
  `/events`, `/api/events`, `/api/traces`.
- `docs/verificacao-e-testes.md` (68-71): o painel "Testes das aplicacoes" saiu; a fonte de
  `testRuns` continua em `.harness/tasks/<id>.json`; API atualizada.
- `docs/glossario.md` (linha 77): texto do `ai ops dashboard`.
- `spec/MON-001.../design.md` §8: nota curta (home = campus; HTML antigo apagado).
