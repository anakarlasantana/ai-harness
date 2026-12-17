# Hooks de sessão — o harness acionado pelo chat (qualquer provedor)

O *guarda-chuva* (`ai ops umbrella sync` → `docs/glossario.md`) escreve a **regra**
no arquivo que cada provedor lê — camada 3 da pirâmide (prosa). Este documento
cobre a camada **acima**: fazer a **sessão do chat disparar o harness sozinha**,
no começo e a cada mensagem, **em qualquer provedor** que tenha mecanismo de
hook.

## O desenho em uma frase

Cada provedor tem o *seu* mecanismo de hook. O harness **gera o adaptador** de
cada provedor (formato dele) e **todos chamam o mesmo script canônico**:

```
provedor (Cline | Kiro | Claude)
   └─ adaptador (gerado por `ai ops umbrella sync --emit`)
        └─ node .harness/hook.mjs <evento>
             └─ ai ops hook <evento>          (0 crédito)
                  ├─ sem .harness/ → sai em silêncio (exit 0)
                  ├─ grava AgentEvent em .harness/logs/events.jsonl (squad=chat)
                  ├─ session_start → garante `ai ops dashboard` no ar
                  └─ session_start | user_prompt_submit → imprime contexto curto
```

**Nunca chama LLM.** O hook só observa (monitor) e injeta contexto — a etapa de
modelo (`ai build code …`) continua sendo decisão do agente pela regra do
guarda-chuva.

## Provedor → mecanismo → arquivo → evento

| Provedor | Mecanismo | Arquivo gerado | Eventos |
| :--- | :--- | :--- | :--- |
| **Cline CLI** | arquivo-script; **o nome do arquivo é o evento** | `.clinerules/hooks/TaskStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `TaskComplete`, `TaskError`, `TaskCancel`, `TaskResume` | `agent_start`(início), `prompt_submit`(mensagem), `tool_call`/`tool_result`(ferramenta), `agent_end`(fim), `agent_error`/`agent_abort` |
| **Kiro** | JSON `version: v1` (`hooks[].trigger` + `action.type=command`) + script | `.kiro/hooks/harness-sessao.json` + `.kiro/hooks/harness-sessao.sh` | `SessionStart`, `UserPromptSubmit`, `Stop` |
| **Claude Code** | `settings.json` → objeto `hooks` (evento → `[{matcher, hooks:[{type:"command",command,timeout}]}]`) — **merge** | `.claude/settings.json` | `SessionStart`, `UserPromptSubmit`, `Stop` |
| **Cursor / Copilot / Codex** | **não têm hook de sessão** → só a regra (prosa) | — (o `check` avisa) | — |

Eventos normalizados do harness: `session_start`, `user_prompt_submit`,
`tool_call`, `tool_result`, `agent_end`, `agent_error`, `agent_abort`, `outro`.
O `ai ops hook` aceita tanto o nome normalizado quanto o nome nativo do
provedor (`TaskStart`, `prompt_submit`, `UserPromptSubmit`, `PreToolUse`,
`SessionStart`, `Stop`…).

**Fase no palco por evento** (o chat também é um agente no escritório 3D):
`session_start`→`waiting`, `user_prompt_submit`→`thinking`,
`tool_call`/`tool_result`→`reading`/`writing`/`testing` (pela tool),
`agent_end`→`done`, `agent_error`/`agent_abort`→`error`. O `taskId` do payload
(opcional) vira `traceId`/`agentId` estável (`chat@<provedor>.<taskId>`) — uma
conversa = um avatar, sem duplicata.

## Comandos

```bash
ai ops umbrella sync --emit     # gera regra + adaptadores de hook (0 crédito)
ai ops umbrella check           # gate: regra + adaptadores presentes (avisos p/ quem não tem hook)
ai ops hook <evento> [--cwd]    # alvo dos adaptadores; lê o payload JSON do stdin
```

- **`umbrella sync --emit`** grava `.harness/hook.mjs` (o adaptador canônico) e,
  para cada provedor declarado em `umbrella.providers`, os adaptadores desse
  provedor.
- **`umbrella check`** reprova (exit 1) se um provedor *com* mecanismo de hook
  ficar sem o adaptador; provedor *sem* hook (cursor/copilot/codex) só vira
  aviso.
- **`ai ops hook`** é quem faz o trabalho; o adaptador só repassa.

## Como desligar

- No contrato do alvo: `.harness/context.json` → `"umbrella": { "hooks": false }`
  (o `sync` deixa de gerar adaptadores e o `check` deixa de exigi-los).
- Ou simplesmente não rode `umbrella sync --emit` num projeto.

## Só age onde há harness

O primeiro passo do `ai ops hook` é verificar `.harness/` no cwd. Sem ele:
exit 0, nenhum arquivo criado. Um repositório sem harness **não paga nada**.

## Como testar

- `node scripts/check-hooks.mjs` (`npm run check:hooks`) — 29 casos: geração dos
  adaptadores, `semHook`, mutação negativa, merge do settings do Claude,
  normalização dos 3 formatos de payload, “sem `.harness/` = silêncio” e a
  gravação do evento (`squad=chat`) em `.harness/logs/events.jsonl`.
- Ver no dashboard: `curl http://127.0.0.1:3000/api/events` cresce a cada
  `ai ops hook …`.
- Numa sessão **nova** do provedor: o hook é lido do disco no início da sessão
  (o Cline CLI lê `.clinerules/hooks/`; o Kiro lê `.kiro/hooks/*.json`; o Claude
  lê `.claude/settings.json`).
