# Plano de Testes — OFF-001 (Fim de sessão no office e modelo real do chat)

**Título:** Fim de sessão no escritório 3D e modelo real do chat
**Tipo de demanda:** Improvement
**Fontes:** validacao de 24/12/2026 do /api/state do agent-office-3d

## 1. Testabilidade

Funcoes puras do `OfficeBridge` (`hookEventOf`, `toOfficePayload`, `toOfficeEnvelope`,
`watchdogExpired`), e a leitura do `globalState.json` do Cline num `mkdtemp`. Nenhum
modelo e chamado; o office real nao e tocado (AGENT_OFFICE_HOME inexistente).

## 2. Requisitos consolidados

| ID | Requisito |
| :--- | :--- |
| CA-1 | `SessionShutdown`/`SessionEnd` → `session_end` (fase) |
| CA-2 | `session_end` → `SessionEnd`; `agent_end` continua `Stop` |
| CA-3 | model real do chat (Cline: globalState plan/act) |
| CA-4 | `session_title` curto no payload |
| CA-5 | watchdog de inatividade envia `SessionEnd` (uma vez) |
| CA-6 | checks com o office desligado |

## 3. Casos de teste

| ID | Caso | Caminho | Prova |
| :--- | :--- | :--- | :--- |
| CT-001 | `SessionShutdown` → `session_end`; `SessionEnd` → `session_end` | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-002 | `session_end` → payload `SessionEnd` | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-003 | `agent_end`/done → `Stop` (não pode virar `SessionEnd`) | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-004 | Cline plan=anthropic/claude-sonnet-4-6 → `model` do evento | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-005 | Cline act=openai-compatible/deepseek-v4-flash → `model` do act | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-006 | `session_title` <= 80 chars | feliz | `unit:scripts/check-office-bridge.mjs` |
| CT-007 | watchdog: sessão inativa além do TTL → `SessionEnd` uma vez | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-008 | mutação: sem `session_end` no mapa → reprova | triste | `unit:scripts/check-office-bridge.mjs` |
| CT-009 | check-hooks roda com o office desligado | feliz | `unit:scripts/check-hooks.mjs` |

## 4. Limitações

- `n/a caminho:permissao: e CLI local (exit code).`
- `n/a caminho:dado-invalido: campos vazios sao mutacao negativa (CT-008).`
- `n/a caminho:duplicidade: o watchdog envia uma vez (CT-007).`
- `n/a caminho:nao-encontrado: artefato ausente = CT-008.`
- `n/a caminho:erro-api: nenhum office real e chamado.`
- `n/a tela: sem UI; prova por funcao pura.`
- `n/a resposta:variantes-de-resposta: e config de agente.`
