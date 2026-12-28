# Monitoramento e escritório 3D (`agent-office-3d`)

O harness tem **dois canais** de monitoramento, ambos locais (loopback), 0 crédito e somente leitura:

| Canal | O que é | Para quem |
| :--- | :--- | :--- |
| **Escritório 3D** (`agent-office-3d`, porta 4317) | a **UI de monitoramento**: um avatar por sessão/subagente com estado, etapa, modelo, ferramenta e tarefa | quem quer ver o trabalho acontecendo |
| **API/SSE do harness** (porta 3000) | `/api/now`, `/api/timeline`, `/api/events`, `/api/projects`, `/api/traces`, `/events` | scripts/consumo programático; ler o que o office não mostra (etapa declarada/inferida, origem, custo) |

Os dois sobem juntos com `ai ops dashboard` (a home `/` redireciona para o office quando ele está no ar).

## Comandos

```bash
npm run office:setup      # clona o vendor, instala, builda servidor+UI e gera o harness-server (adapter harness)
ai ops dashboard          # sobe o office (4317) + API/SSE do harness (3000)
ai ops dashboard --no-office   # só a API/SSE (sem subir/redirecionar o office)
ai ops office state       # mostra o que o office exibe agora por agente + reprova fidelidade quebrada
ai ops office state --json
ai ops office state --project IN
ai ops office state --state /caminho/api-state.json   # offline (lê um salvamento de GET /api/state)
ai ops hook <evento>      # o alvo dos hooks de sessão (alimenta o monitor); ver hooks-de-sessao.md
```

`ai ops office state` imprime `kind | name | role | model | state | tool | task | tools | err` e sai
com **exit 1** quando a fidelidade está quebrada (`role='Claude Code'` num projeto com `.harness`,
`errorCount>0`).

### Endpoints da API/SSE do harness (3000)

| Rota | O que devolve |
| :--- | :--- |
| `GET /` | 302 para o office quando ele responde; senão página mínima ("office fora do ar") |
| `GET /events` | SSE dos eventos visíveis (`?project=`, `?include=simulated`) |
| `GET /api/events` | replay dos eventos visíveis (`?since=<n>&project=&include=simulated`) |
| `GET /api/projects` | projetos presentes no log central |
| `GET /api/now` | painel "Agora" (agentes ativos e falhas recentes; inclui `stage`, `stageOrigin`, `stageWhy`, `shellClass`, `traceId`) |
| `GET /api/timeline?trace=<id>` | linha do tempo de uma demanda (etapas, gates, eventos, custo, `gate`) |
| `GET /api/traces` | os JSONs de `.harness/tasks` |

## Arquitetura

```
chat (Kiro/Cline/Claude)
  └─ hook de sessão → ai ops hook <evento>            (src/hooks/HarnessHook.ts)
       └─ gravador central  ~/.harness/logs/events.jsonl   ← SSOT (AgentEvent v:1; espelho por projeto)
            └─ emitAgentEvent → sendOfficeEvent             (src/monitor/OfficeBridge.ts)
                 ├─ segmento `harness` (OfficeHarness.ts)   → POST /api/events/harness
                 │    (quando o office anuncia o adapter; harness-server.mjs)
                 └─ segmento `claude-code`                  → POST /api/events/claude-code
                      (fallback / office padrão)
                            └─ agent-office-3d (127.0.0.1:4317) → OfficeEngine → WS → 3D

dashboard (3000)  → lê o log central (MonitorView)  → /api/now, /api/timeline, /events (SSE)
                  → watchdog: sessão inativa além de HARNESS_OFFICE_IDLE_SESSION_MS → session_end (OfficeWatchdog)
```

Módulos (`src/monitor/`):

| Módulo | Papel |
| :--- | :--- |
| `OfficeBridge.ts` | traduz `AgentEvent` → payload do adapter (`claude-code` ou `harness`); `hookEventOf`, `toOfficePayload`, `toOfficeEnvelope`; `sendOfficeEvent` (fire-and-forget); lê a config do office (`~/.agent-office-3d/config.json`); `officeProviderSegment` |
| `OfficeHarness.ts` | payload do adapter `harness` (`agent_name`=etapa, `agent_role`=persona, `model`, `detail`) |
| `OfficeMeta.ts` | `isMetaAgent` (`flow@`/`stage@`), `policyAlertOf` (`alerta:*`) |
| `OfficeWatchdog.ts` | sessão inativa além do TTL → `session_end` (uma vez) |
| `SubagentPending.ts` | subagentes pendentes (sem `done`) → fechados no `agent_end`/próxima tool do pai |
| `OfficeState.ts` | lê `/api/state` (arquivo) + `evaluateOfficeFidelity` (o `ai ops office state`) |
| `OfficeService.ts` | sobe/mantém o serviço do office (prefere `harness-server.mjs`) |
| `MonitorView.ts` | regras de apresentação do harness (`visibleEvents`, `nowPanel`, `timelineOf`) |
| `DemandGate.ts` | portão (G1/G2) e provas por critério para a timeline |

## O que aparece no escritório (e o que não)

- **Avatar por sessão e por subagente**; `name` = etapa (main) ou persona (subagente); `role` =
  persona; `model` real; `currentTask` = `<demanda> · <etapa>`; `currentTool`; `state`.
- **Estados do office**: `available`, `working`, `waiting`, `done`, `error`, `disconnected`,
  `unknown`.
- **Não aparece**: o texto do prompt/comando (por design); o `stage`/`stageOrigin` do harness (use
  `/api/now`); "etapa" como campo do office (o adapter `harness` leva no `agent_name`); custo
  (`metrics`) — está em `ai ops cost`/`/api/timeline`.
- **Limites do office**: `DESK_COUNT=10` (acima disso vai ao lounge); sessão sem eventos removida
  em 3 h; `sessionTitle` é aceito pelo adapter e descartado pelo engine; no adapter `claude-code`
  o `model` só é guardado para o main.

A tabela completa `AgentEvent → payload → campo do office` e os detalhes de fidelidade (OFF-001 /
OFF-002) estão em [`hooks-de-sessao.md`](hooks-de-sessao.md#fim-de-sessão-x-fim-de-turno-off-001).

## Variáveis de ambiente

| Variável | Efeito |
| :--- | :--- |
| `HARNESS_OFFICE_DISABLED=1` (ou `AGENT_OFFICE_DISABLED=1`) | desliga a ponte (nada é enviado ao office) |
| `HARNESS_OFFICE_PROVIDER=harness\|claude-code` | força o segmento do POST |
| `HARNESS_OFFICE_IDLE_SESSION_MS` | TTL do watchdog de sessão inativa (default 30 min) |
| `AGENT_OFFICE_HOME` | pasta de config do office (default `~/.agent-office-3d`) |
| `AGENT_OFFICE_PORT` | porta do office (default 4317) |
| `DASHBOARD_PORT` | porta da API/SSE do harness (default 3000) |

## Config do office (`~/.agent-office-3d/config.json`)

`{ port, token }` (obrigatórios; o `office:setup` cria). Campos aditivos do harness:
`harness: true` (lido pelo `OfficeBridge` para usar o segmento `harness` — o `office:setup` e o
`OfficeService` o gravam ao subir o `harness-server`). O token nunca é impresso.

## Diagnóstico rápido

```bash
curl -s http://127.0.0.1:4317/api/health     # providers deve incluir "harness" (harness-server) e/ou "claude-code"
ai ops office state                          # tabela + fidelidade (exit 1 se quebrada)
curl -s http://127.0.0.1:3000/api/now        # o que o harness sabe (etapa/origem/traço)
```

Se o office mostrar `Claude Code`/nomes sorteados: o serviço em execução é o antigo (`server.mjs`
sem o adapter) — confira `providers` no `/api/health` e reinicie com `ai ops dashboard`
(`harness-server.mjs`).

