---
id: OFF-001
titulo: Fim de sessão no escritório 3D e modelo real do chat
tipo: Improvement
persona: Mantenedor do ai-harness / quem usa o escritório 3D para ver os agentes
prioridade: ALTA
origem: validacao em 24/12/2026 - 22 agentes no /api/state; 4 do affiliate parados ha ~111min,
  model=null e role='Claude Code'
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-28T23:25:50.656Z
aprovado_sha: d69c89423883f76c0bd2327519dd6efdd0685b520b0e9175c37616c3a96d45c5
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
---

## História

Como quem observa o escritório 3D, quero que **o agente saia do escritório quando a sessão
termina** (fechar o chat/CLI) e que o painel mostre o **modelo real** do agente, para não
conviver com "moradores" fantasmas nem com `Claude Code` / modelo vazio onde o modelo é
outro (ex.: claude-sonnet-4-6 no plan e deepseek no code).

## Contexto (medido em 24/12/2026)

- `/api/state` do `agent-office-3d` (127.0.0.1:4317): 22 agentes, quase todos
  `model=null`, `role='Claude Code'`. Os 4 do `affiliate-automation` tinham
  `lastEventAt` ~111 min atrás e seguiam `state=available` (idle).
- Doc do office (`docs/claude-code-integration.md`): o **único** evento que tira o agente é
  `SessionEnd` → `session.end` → `disconnected` → removido em `sessionRemoveMs` (10 min).
  `Stop` → `turn.stop` → `done` → `available` (fica no escritório). Sem nada por
  3h (`inactiveRemoveMs`) o office remove "abandoned".
- `OfficeBridge.hookEventOf` mapeia `done→Stop` e `error→StopFailure/PostToolUseFailure`;
  **não existe `SessionEnd`** em lugar nenhum do harness (`grep SessionEnd src/` = 0).
- `OfficeBridge.toOfficePayload` só manda `model` quando `event.model !== 'chat'`; o
  hook do Cline grava `model:'chat'` (payload do Cline não traz modelo) → `model=null`.
- `role` do agente principal é `defaultRole(provider)` = `'Claude Code'` (o único
  adapter implementado é `claude-code`); o payload do adapter não aceita
  `agentName`/`agentRole`.
- O Cline CLI tem o hook `SessionShutdown`, e o adapter do office **já escuta**
  `SessionEnd`; os 18 agentes de workspaces `harness-hooks-*`/`harness-flow-*`/`alvo-*`
  existem porque os checks usam o office real (a ponte não fica desligada nos testes).

## Regras de negócio

- RN-1: novo evento normalizado `session_end`. `SessionShutdown`/`session_shutdown`
  (Cline) e `SessionEnd` (Claude) → `session_end`. `TaskComplete`/`Stop`/`taskcomplete`
  continuam `agent_end` (fim de TURNO, nunca `session_end`).
- RN-2: `HarnessHook` emite a fase `session_end` (novo valor de `AgentPhase`) com o
  `sessionId`; o `OfficeBridge` mapeia `session_end→SessionEnd` (e nunca `Stop`).
- RN-3: watchdog de inatividade no `OfficeBridge`/dashboard: sessão com último evento
  há mais de `HARNESS_OFFICE_IDLE_SESSION_MS` (default 30 min) e sem `session_end` ganha
  um `SessionEnd` (best-effort; fecha os "abandonados" quando o CLI morre sem aviso).
- RN-4: `model` real do chat: no Cline, ler
  `~/.cline/data/globalState.json` (`planModeApiProvider`/`planModeApiModelId`,
  `actModeApiProvider`/`actModeApiModelId`, `mode`) e usar `model` = `<provider>/<modelId>`
  do modo ativo (ex.: `anthropic/claude-sonnet-4-6` ou
  `openai-compatible/deepseek-v4-flash`); o Kiro já usa `agentModelOf`. O bridge passa a
  enviar `model` quando houver (não descarta mais só porque o `model` do evento é
  'chat' — só omite se não houver nenhum).
- RN-5: `session_title` curto (<= 80 chars) no payload: o `project` (basename do cwd)
  ou o id da demanda ligado.
- RN-6: os checks do harness (hooks/agent-event/office-bridge) rodam com
  `HARNESS_OFFICE_DISABLED=1` para não criar agentes no office real.

## Critérios de aceite

- **CA-1** — When `SessionShutdown`/`SessionEnd` chega ao hook, the system shall normalizar para `session_end` e emitir a fase `session_end`.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-2** — When o evento é `session_end`, the system shall mapear para `SessionEnd` no payload do office (e `agent_end` continua `Stop`).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-3** — Where o Cline está com plan=anthropic/claude-sonnet-4-6, the system shall usar esse nome como `model` do evento do chat (e o do act no outro modo).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-4** — When o evento tem `cwd`/project, the system shall enviar `session_title` curto (<= 80 chars).
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-5** — If uma sessão fica sem evento além de `HARNESS_OFFICE_IDLE_SESSION_MS`, then the system shall enviar `SessionEnd` para ela (watchdog), uma vez.
  prova: `unit:scripts/check-office-bridge.mjs`
- **CA-6** — When os checks rodam, the system shall estar com o office desligado (`HARNESS_OFFICE_DISABLED=1`) e não criar agentes no office real.
  prova: `unit:scripts/check-hooks.mjs`

## Não-objetivos

- Trocar o `role` "Claude Code" (precisa de adapter/vendor novo).
- Mexer no `agent-office-3d` (vendor).
- Aprovar spec (humano/terminal).

## Histórico

- 2026-12-24: spec criada apos validacao do /api/state do office (22 agentes, model=null).
- 2026-12-28T23:25:50.656Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha d69c89423883; avisos aceitos: 6
