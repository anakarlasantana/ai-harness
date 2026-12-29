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

O destino de cada provedor é dado, em `src/context/ProviderHookTable.ts`.
Provedor novo entra como uma linha dessa tabela.

| Provedor | Onde ele lê o hook | Eventos | Delegação a subagente |
| :--- | :--- | :--- | :--- |
| **Kiro CLI** | campo `hooks` do JSON de **cada agente** (`.kiro/agents/<agente>.json`). O agente embutido (`kiro_default`) não aceita hooks, por isso o alvo declara `umbrella.defaultAgent` e o sync grava `chat.defaultAgent` em `.kiro/settings/cli.json` | `agentSpawn`, `userPromptSubmit`, `preToolUse`, `postToolUse`, `stop` | `subagent` |
| **Cline CLI** | `.clinerules/hooks/<Evento>` (o nome do arquivo é o evento) | `TaskStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `TaskComplete`, `TaskError`, `TaskCancel`, `TaskResume` | — |
| **Claude Code** | objeto `hooks` do `.claude/settings.json` (merge, preserva hooks de outro dono) | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop` | `Task` |
| **Cursor / Copilot / Codex** | não têm hook de sessão: só a regra em texto (o `check` avisa) | — | — |

**Paridade entre provedores.** Os hooks do alvo listados em `umbrella.importHooks`
(formato `v1`, `action.type: command`) entram no Kiro (campo `hooks` de cada agente) **e** no
Claude Code (`.claude/settings.json`), no evento de mesmo nome. Evento que o provedor não tem
(ex.: `PostFileCreate`) e hook do tipo `agent` ficam fora nos dois. Única tradução: no `Stop`,
o Kiro continua o turno com exit 1 e o Claude só com exit 2, então o comando importado no
Claude é `<comando>; c=$?; [ "$c" -eq 1 ] && exit 2; exit "$c"`. Tirar um arquivo de
`importHooks` remove o comando dos dois.

**Bloqueio chega ao provedor.** O adaptador `.harness/hook.mjs` sai com 0 em qualquer erro,
exceto quando o `ai ops hook` sai com 2 (recusa deliberada): aí repassa o 2 e o motivo no
stderr. Até 29/12/2026 ele saía sempre com 0, e nenhum `block` do harness recusava nada.

> Versões antigas gravavam o hook do Kiro em `.kiro/hooks/harness-sessao.*`, que o
> Kiro CLI **não lê**. O `sync` remove esses arquivos e o `check` reprova se eles
> voltarem. Hooks próprios do alvo nesse formato (`version: v1`) entram nos agentes
> declarando-os em `umbrella.importHooks`.

**Delegação visível.** Quando o agente chama a ferramenta de delegação do
provedor, o hook grava um evento do agente delegado (`parentId` = quem delegou,
`model` = o do agente) e, se o agente é de etapa (`<prefixo><etapa>`, prefixo em
`umbrella.agentPrefix`, default `harness-`), um passo do fluxo da demanda.

**Origem do evento.** Todo evento sai com `source` (`real`, `simulated`, `test`)
e `provider`. O monitor mostra só `real` por padrão. O `npm run check` roda com um
`HARNESS_HOME` temporário e reprova se algum check escrever no log central real.

Eventos normalizados do harness: `session_start`, `user_prompt_submit`,
`tool_call`, `tool_result`, `agent_end`, `agent_error`, `agent_abort`,
`session_end`, `outro`.
O `ai ops hook` aceita tanto o nome normalizado quanto o nome nativo do
provedor (`TaskStart`, `prompt_submit`, `UserPromptSubmit`, `PreToolUse`,
`SessionStart`, `Stop`, `SessionEnd`, `SessionShutdown`…).

**Fase no palco por evento** (o chat também é um agente no escritório 3D):
`session_start`→`waiting`, `user_prompt_submit`→`thinking`,
`tool_call`/`tool_result`→`reading`/`writing`/`testing` (pela tool),
`agent_end`→`done`, `agent_error`/`agent_abort`→`error`,
`session_end`→`session_end`. O `taskId` do payload
(opcional) vira `traceId`/`agentId` estável (`chat@<provedor>.<taskId>`) — uma
conversa = um avatar, sem duplicata.

**Fim de sessão x fim de turno (OFF-001).** `agent_end` (Stop/TaskComplete) é
fim de **turno**: o agente fica no escritório (`done`→`available`). Só o
`session_end` (SessionEnd no Claude, SessionShutdown no Cline) vira `SessionEnd`
no office e tira o agente (`disconnected`→removido). Se o CLI morrer sem avisar,
o watchdog do dashboard emite `session_end` para a sessão sem eventos além de
`HARNESS_OFFICE_IDLE_SESSION_MS` (default 30 min); os checks rodam com
`HARNESS_OFFICE_DISABLED=1` e não criam agentes no office real. O `model` do
chat do Cline vem de `~/.cline/data/globalState.json` (plan/act) e o
`session_title` é o basename do `cwd`.

**Escritório fiel (OFF-002): etapa, demanda, subagentes e modelo.** A ponte
`src/monitor/OfficeBridge.ts` (adapter `claude-code`) e o `src/monitor/OfficeHarness.ts`
(adapter `harness`, `vendor/agent-office-3d/dist-server/harness-server.mjs`) traduzem o
`AgentEvent` para o que o office mostra:

| AgentEvent | payload → campo do office | aparece como |
| :--- | :--- | :--- |
| main, `squad=code` | `agent_name=code`, `agent_role=harness-orchestrator` | `code` · `harness-orchestrator` |
| delegação (`parentId`+`handoff`) | `SubagentStart` + `agent_id`/`agent_type=persona`, `model`, `tool_detail.description="73736 · code"` | `code-reviewer` · `qwen3-coder-next` · `73736 · code` |
| `phase=done` do pai (`agent_end`) | fecha subagentes pendentes → `SubagentStop` | subagente sai em ~12 s (não fica `unknown` 3 h) |
| `flow@<traceId>` (transição `validated`/`approved`) | `null` | não cria avatar (nem `StopFailure`) |
| `flow@` + `alerta:*` | `Notification notification_type=policy_alert` | aviso (sem erro) |
| `traceId` de demanda | `session_title="<projeto> · <demanda>"` | título curto (≤ 80) |
| `model=auto` | omitido | — |
| chat sem `sessionId` | `session_id=chat_<projeto>` | uma sessão por projeto |

Limites do office (não corrigidos aqui): 7 estados (`available/working/waiting/done/error/
disconnected/unknown`), sem "etapa"; `sessionTitle` é aceito pelo adapter e **descartado**
pelo engine; `model` só é guardado para o main (no adapter `claude-code`); `DESK_COUNT=10`
(acima disso vai ao lounge); sessão sem eventos removida em 3 h; `tool_detail.description`
só é lido com `tool_name ∈ {Agent, Task}`. Diagnóstico: `ai ops office state`
(`--state <arquivo>`, `--json`, `--project`) imprime a tabela e reprova (exit 1) quando a
fidelidade está quebrada (`role=Claude Code`, `errorCount>0`). O panorama do monitoramento
(comandos, endpoints, arquitetura, variáveis) está em [`monitoramento-e-office.md`](monitoramento-e-office.md).

## Demanda, etapa por evidência e política de fluxo (MON-009)

**O chat vinculado a uma demanda.** O `traceId` é a **demanda** quando há
vínculo; senão continua a sessão. O vínculo nasce só de evidência explícita:
comando `ai` com o id de uma spec que existe (`ai spec review 73737`,
`ai build code … --spec 73737`) ou escrita dentro de `spec/<ID>-*/`. Ler ou
listar outra spec não vincula. O mapa `sessionId → demanda` fica em
`.harness/state/session-demand.json` (fora do git).

**A etapa exibida tem origem e motivo** (`stageOrigin` / `stageWhy` no evento):
`declarada` (agente `<prefixo><etapa>` ou comando `ai`), `delegada` (subagente),
`inferida` (ação observada: escrita/leitura/teste) ou `desconhecida`. O `auto`
do orquestrador continua `chat`/`auto`: o modelo jamais é inferido.

**Classe do `shell`.** O comando é classificado pelo efeito em `reading`,
`writing`, `testing` ou `other` (composto: o de maior peso); o **texto do
comando não é gravado** — vai só `shellClass`. Padrões de teste do alvo entram
em `flow` no contrato.

**Política de fluxo (`flow` no `.harness/context.json`).** `mode` `off`
(default) | `warn` | `block`. Em `warn` o hook registra o alerta e **permite**;
em `block` recusa antes da ação (exit 2 no `preToolUse`) com o motivo e a
correção. Regras: escrita de
produto sem spec aprovada; `code` de demanda com risco (G2) sem delegação a
agente de etapa; revisão pelo próprio autor; e, no fim do turno, arquivo de
produto alterado sem escrita observada (edição por script escapa do hook; o que
já estava alterado antes da sessão não conta). Demanda pequena pode ser feita
no chat.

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
  (o Cline CLI lê `.clinerules/hooks/`; o Kiro CLI lê o `hooks` do agente da
  sessão; o Claude lê `.claude/settings.json`). No Kiro, `/hooks` lista o que o
  agente atual carregou.


## Guard de comandos (`flow.guard`) — recusar antes da ação

O hook também **recusa** a ação (exit 2 no `preToolUse`/`PreToolUse`), por regras que
o **alvo** declara em `flow.guard` no `.harness/context.json`. O motor
(`src/hooks/CommandGuard.ts`) não traz regra nenhuma: o que é proibido, as frases de
autorização e os caminhos protegidos são política do alvo.

```json
"flow": { "guard": {
  "mode": "warn",
  "authorizationFile": ".harness/state/autorizacao",
  "protectedPaths": ["\\.harness/hooks/", "(^|[\\s/])AGENTS\\.md"],
  "rules": [
    { "id": "git-push", "on": "shell", "pattern": "(^|[\\s\"'(])git\\s+push(\\s|$)",
      "requireScope": "push", "message": "push exige autorização", "fix": "peça a frase ao usuário" },
    { "id": "remote-write", "on": "tool", "server": "azure", "action": "(^|_)(update|create)_",
      "requireScope": "remote", "message": "escrita remota exige autorização" }
  ]
} }
```

- **Um motor, dois provedores.** `normalizeGuardCall` converte o payload do Kiro
  (`execute_bash`, `fs_write`, `@srv/acao`, `srv___acao`, `mcp_srv_acao`) e do Claude
  (`Bash`, `Write`, `mcp__srv__acao`) numa forma única. A regra do alvo não sabe qual
  provedor chamou. Escreva `action` como `(^|_)verbo_objeto$`: alguns nomes do Kiro não
  separam servidor de ação.
- **Modo** `off` (default) | `warn` (avisa e permite) | `block` (exit 2). Cada regra pode
  fixar o próprio `mode`. Comece em `warn` e passe a `block` depois de medir falso positivo.
- **`shell`** casa o regex em cada comando simples (`a && b | c` vira três), sem mascarar
  aspas: `bash -c "git push"` tem de ser pego. `unless` isenta o comando inteiro.
- **`tool`** filtra por `server`/`action`; `whenInput` aplica a regra só se os campos casam;
  `requireInput` aplica quando algum campo **não** casa (restringe o que o escopo permite).
- **Autorização** é o arquivo `key=value` do alvo (`ate`, `escopos`, `ate_<escopo>`), gravado
  por um hook a partir da frase do usuário. `requireScope` isenta a regra enquanto o escopo
  estiver no prazo; cada escopo tem o próprio prazo. O arquivo é **sempre** protegido contra
  escrita do agente (por ferramenta de arquivo ou shell), sem o alvo precisar listá-lo.
- **Falha à vista:** contrato inválido avisa no stderr em vez de silenciar. Regex inválida
  reprova na leitura do contrato.
- **Medição:** cada disparo (em `warn` ou `block`) vira uma linha em `.harness/logs/command-guard.log`
  do alvo (nome próprio para não misturar com o `guard.log` de hooks do alvo): hora, ação, provedor, tipo da chamada (`shell`, `write`, `mcp`) e regra. O texto do
  comando e o caminho **não** são gravados. É a base para decidir quando passar de `warn` a `block`.
- **O que o guard não faz:** não reconhece o que as regras não descrevem, e quem escreve
  script que grava fora do que o regex enxerga o contorna. Ele reduz erro do agente; não é
  sandbox.

Prova: `npm run check:guard` (mesmos casos com payload do Kiro e do Claude, hook real,
prazo por escopo, mutações).

### Autorização pela frase do usuário (`flow.guard.authorization`)

Quem grava o arquivo de autorização é o hook de `user_prompt_submit`: só o texto que a
**pessoa** digitou chega ali, então o agente não se autoriza (e o guard protege o arquivo).
O motor (`src/hooks/PromptAuthorization.ts`) não traz frase nenhuma; o alvo declara:

```json
"authorization": {
  "minutes": 60,
  "grants": [{ "scope": "commit", "phrases": ["autorizo\\s+(o\\s+)?commits?"] }],
  "revoke": ["revog[oa]r?\\s+(a\\s+)?autoriza"],
  "deny":   ["(nao|sem|nunca)\\s+(te\\s+)?autoriz"],
  "notice": "texto de regras do alvo anexado ao aviso"
}
```

- Os regex são testados em minúsculas e **sem acento**.
- Texto colado (`<pasted_content …>`, marca do Claude Code) não autoriza.
- Negação (`deny`) não concede; `revoke` apaga tudo.
- Cada escopo tem prazo próprio (`ate_<escopo>=`); frase nova **soma** aos escopos vigentes.
- A frase vem de `payload.prompt` (Kiro CLI e Claude) ou da variável `USER_PROMPT` (Kiro IDE).
- O aviso de concessão sai no stdout do hook, que os dois provedores injetam no contexto.
  O log (`.harness/logs/authorization.log`) guarda escopo e hora, nunca o texto da mensagem.

Prova: `npm run check:prompt-authorization`.
