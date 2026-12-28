# Verificação: prontidão e ponta-a-ponta

O harness **não conhece** a stack de nenhuma aplicação. Ele executa o que o alvo
declara, digere o resultado e registra a execução. É o que permite o mesmo
`ai verify e2e` servir para apps diferentes sem uma linha de código nova aqui.

## 1. O que a aplicação declara (`.harness/context.json`)

```jsonc
{
  "verification": {
    // O "definition of done" do repositório em UM comando.
    "readiness": { "command": "make ready", "timeoutMs": 300000 }
  },
  "e2e": {
    "before":  ["make e2e-up"],           // prepara (stack, seed, fixtures)
    "command": "make e2e",                // roda as jornadas e escreve evidência
    "after":   ["make e2e-down"],         // roda SEMPRE (finally)
    "journey": { "cliente": "make e2e-cliente" },
    "timeoutMs": 900000,
    "evidenceDir": "evidence",            // onde o alvo grava os artefatos
    "digest": "resumo.md",                // resumo legível do alvo
    "logs": [
      { "name": "backend",  "command": "docker compose -p app_e2e logs --since {since} backend" }
    ],
    "allowlist": [{ "status": 404, "path": "/store/locales" }]
  }
}
```

`{since}` é substituído pelo início da execução. Tudo é comando declarado — o
harness nunca adivinha stack, container ou porta.

## 2. Os dois comandos

| Comando | O que roda | Quando usar |
| :--- | :--- | :--- |
| `ai verify ready` | `verification.readiness.command` | antes de commitar (o gate do repo) |
| `ai verify e2e [--journey nome]` | `before → command → logs → after` | jornada de ponta-a-ponta |
| `ai verify e2e --keep` | mantém a stack de pé (não roda `after`) | investigar depois da falha |
| `ai verify e2e --skip-before` | pula o preparo | **só** com a stack já aquecida |

Ordem dentro da jornada: `before` → jornada → **logs** → `after`. Os logs são
lidos **antes** da limpeza de propósito: `after` costuma ser `compose down`, que
remove o container — e o log com ele. Os passos aparecem no digest na ordem em
que rodaram *e* a seção `## logs` traz o que interessa de cada serviço.

`ai qa` também passa a preferir `verification.readiness` sobre a detecção de
stack: um "pronto" no repo, um comando.

## 3. Saída (o contrato que o agente lê)

```
e2e · cliente · minha-app   PASSOU  (46,2s)
  4 passo(s) · 5xx 0 · console 0 · task e2e-cliente-202611172001
  digest: .harness/tests/2026-11-17T20-01-16-915Z/digest.md
```

O **digest** tem teto de 60 linhas: passos, fatos (5xx, console), allowlist,
últimas linhas de log por serviço e onde olhar. É o que substitui mandar trace
bruto para o modelo.

## 4. Observabilidade

- `.harness/tasks/<id>.json` → `testRuns[]`: cada execução com passos,
  duração, fatos, `evidenceDir` e `digestPath`.
- `.harness/tests/<runId>/digest.md`: o resumo da execução.
- **Monitor 3D** (`ai ops dashboard`): sobe o **agent-office-3d** (`http://127.0.0.1:4317/#/office`)
  e a **API/SSE do harness** (`http://127.0.0.1:3000`, SSE `GET /events`, replay `GET /api/events`,
  `GET /api/projects`, `GET /api/now`, `GET /api/timeline`, `GET /api/traces`). A home em `/`
  redireciona para o office (`--no-office` desliga). A ponte `src/monitor/OfficeBridge.ts`
  traduz o `AgentEvent` para o payload do adapter `claude-code` do office
  (`POST /api/events/claude-code`); com o adapter `harness` (OFF-002, `harness-server.mjs`),
  manda `agent_name`=etapa e `agent_role`=persona. `ai ops office state` mostra o que o office
  exibe e reprova fidelidade quebrada. A UI antiga (Harness HQ embutido), `vendor/models/` e a
  dependência `three` saíram; `testRuns` segue em `.harness/tasks/<id>.json` via `GET /api/traces`.
- **Fluxo completo da feature (MON-004)**: eventos `stage {from,to,state,actor}` (aditivo ao
  `v:1`) — o `runStage` emite `start`/`done`, `ai spec approve` emite `approved` (humano),
  `ai verify ready` emite `validated`/`blocked` (harness). No escritório 3D um avatar
  **viajante** sai da sala `from` e caminha até a sala `to` (feixe + arco), a sala acende e
  recebe selo ✓/👤/✗; o HUD ganha a **timeline da feature** (spec → plan → code → qa →
  review → debug → ship → validated) por `traceId`. Simulação: `node scripts/simulate-fluxo.mjs`
  (0 crédito). O commit continua manual (o harness não executa git).
  **HU de ponta a ponta**: `node scripts/simulate-hu.mjs [--dir <ws>] [--id HU-SIM-001]` dirige os
  comandos reais (`spec new` → `spec review` → `spec approve --por` (humano) → `plan create/verify`
  → [etapas de LLM com provider fake] → `verify ready <HU>`) e imprime a timeline da HU no
  `events.jsonl`; 0 crédito.
- **Presença, sessão e filtros (MON-005)**: `done`/`error` é **encerrado** — sai do palco
  (byId + 3D) após `PRUNE_MS` (120s); `flow@`/`stage@` são meta (não contam como agente
  ativo); o chat é **uma persona por provedor** (`chat@cline`), com a conversa em
  `sessionId` e o turno em `runId`; a HUD ganhou filtros (só ativos, janela de tempo) e
  contadores ativos/encerrados; o fallback `/api/traces` ignora ticket terminal/antigo
  (7 dias) e usa o squad real (não `squad = t.id`).
- **Monitor CENTRAL (MON-006)**: o harness é genérico — o monitor é **um só** para qualquer
  projeto. O log é `<HARNESS_HOME>/logs/events.jsonl` (default `~/.harness`, `HARNESS_HOME`
  redireciona) e cada evento traz `project` (basename do cwd) + `cwd`; há espelho no JSONL do
  projeto (`<repo>/.harness/logs/events.jsonl`) quando o projeto tem `.harness/`. O dashboard lê
  o central (`/api/projects` e `?project=<nome>` no `/events`/`/api/events`) e a HUD tem o
  filtro **Projeto**. Emissão centralizada por `emitAgentEvent(cwd, ev)` /
  `new EventBus(logPath, { centralCwd })`.
- API: `GET /events` (SSE), `GET /api/events` (replay), `GET /api/projects` (projetos), `GET /api/traces` (tasks).

## 5. Onboarding de um alvo novo (4 itens, ~30 min)

1. `AGENTS.md` na raiz (regras e limites; o harness lê como instruções).
2. `.harness/context.json` com `verification.readiness` e/ou `e2e`.
3. O comando de prontidão tem de existir no repositório (`make ready`,
   `npm run lint && npx jest`, `./tests/e2e/run.sh`…).
4. A raiz do alvo é onde o CLI roda (`package.json` + `.git`).

Sem cadastro no harness: o contrato é declarativo por desenho.

## 6. Limites (declarados)

- **Sem auto-merge**: o `ai verify e2e` para no veredito; merge é decisão humana.
- **Sem corrigir o alvo**: quem conserta é `ai rework`, com o digest na mão.
- **Sem esconder falha**: `--skip-before` é diagnóstico, não caminho feliz —
  sem o preparo, o alvo pode falhar por ambiente e o digest diz isso.
