# Desenho — OFF-001

## Onde vive

| Camada | Arquivo | Papel |
| :--- | :--- | :--- |
| evento | `src/hooks/HarnessHook.ts` | `session_end` no EventoNormalizado; `SessionShutdown`/`SessionEnd` → `session_end`; fase `session_end` |
| tipo | `src/core/AgentEvent.ts` | `AgentPhase` ganha `session_end` |
| tabela | `src/context/ProviderHookTable.ts` | `SessionShutdown: 'session_end'` (cline), `SessionEnd: 'session_end'` (claude) |
| ponte | `src/monitor/OfficeBridge.ts` | `session_end→SessionEnd`; `model` real (Cline globalState); `session_title`; `watchdogExpired` |

## Fronteira

- `session_end` é FIM DE SESSÃO; `agent_end` continua TURNO (Stop).
- O watchdog é puro (`watchdogExpired(lastEventAt, now, ttl)`) para ser testável sem rede.
- A leitura do globalState do Cline é um helper puro (`clineChatModel(home)`) testável em mkdtemp.
