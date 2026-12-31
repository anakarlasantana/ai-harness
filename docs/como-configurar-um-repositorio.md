# Como configurar o harness num repositório (checklist de onboarding)

Para um projeto que quer usar o harness em **qualquer chat de provedor** (Cline,
Kiro, Claude…) e funcionar 100%: sem esquecer nenhuma peça.

> Fonte do contrato: `.harness/context.json.example` (os campos são validados;
> o `check:docs` deste repo garante que este guia continua resolvendo).

## 0. Duas decisões obrigatórias, por repositório

Todo repositório que adota o harness precisa fechar estas duas coisas **antes** do
primeiro `ai build`. Sem elas o chat não aciona o harness e o custo por etapa não
é aplicado.

1. **Declarar o provedor usado no repositório** em `.harness/context.json`
   (`"provider": "kiro" | "openai" | "claude"`). Esse campo vence as variáveis de
   ambiente (`OPENAI_*`, `HARNESS_*`), que podem vazar de outro projeto ou do
   terminal. Repositório que usa só o Kiro fixa `"provider": "kiro"`: o harness
   usa o CLI/SSO local e ignora o endpoint do ambiente.
2. **Rodar `ai ops umbrella sync --emit`** e confirmar com `ai ops umbrella check`.
   É isso que instala a regra de roteamento e os hooks de sessão no Kiro, no Cline
   e no Claude. Sem os hooks, o chat segue com um modelo só e o harness não
   registra nem otimiza nada. Repita o comando quando mudar a lista de provedores
   em `umbrella.providers`, e abra uma sessão nova depois (os hooks são lidos no
   início da sessão).

Confira as duas com `ai ops doctor` (deve mostrar o provedor do repositório e a
origem `.harness/context.json`) e `ai ops umbrella check`.

## 1. Pré-requisitos

| Item | Como conferir |
| :--- | :--- |
| Node ≥ 18 | `node -v` |
| CLI `ai` no PATH | `ai --help` (bin `dist/index.js` do `ai-harness`) |
| **Provedor definido** (`provider` no `context.json`) | `ai ops doctor` mostra o provedor esperado. Com `openai`, exige tool-calling no `.env`; com `kiro`, exige `kiro-cli-chat` no PATH |

O **tool-calling** é o que faz `ai build code` implementar de verdade. DeepSeek
`deepseek-v4-pro` fala tool-calling nativo no protocolo OpenAI-compatible.
Sem tool-calling, a etapa `code` termina com `toolCalls: 0` e não escreve nada
(o modelo devolve o DSML em texto).

## 2. `.harness/context.json` (o contrato do alvo)

Crie copiando de `.harness/context.json.example`. O que **não pode faltar**:

| Campo | Para quê |
| :--- | :--- |
| `lintCommand` / `testCommand` | o portão estático e os testes (`npm run check` / `npm test`) |
| `verification.readiness.command` | o “definition of done” (`ai verify ready` executa isto) |
| `verification.api.command` | (opcional) persona de API; fica fora do readiness |
| `umbrella.providers` | os chats que o projeto usa: `["cline","kiro","claude","cursor","copilot"]` |
| `umbrella.hooks` | `true` (default) = gera os adaptadores de hook de sessão |
| `umbrella.defaultAgent` | agente padrão para provedor que só aplica hook a agente nomeado (Kiro CLI). Sem ele o `check` reprova |
| `umbrella.importHooks` | hooks próprios do alvo (`version: v1`) que passam a rodar junto dos hooks do harness |
| **`mcpServers` + `mcpTools`** | **sem isto a etapa `code` não tem ferramenta** — `toolCalls: 0`. Declare o servidor de filesystem com a raiz do repo e a whitelist por etapa (`code` pode ler/escrever; `plan`/`spec` só ler) |
| `workspaceRoot` | a raiz absoluta (usada pelo `umbrella sync`) |

Exemplo mínimo de `mcpServers`/`mcpTools` (troque `<RAIZ>`):

```json
"mcpServers": {
  "filesystem": {
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "<RAIZ>"],
    "autoApprove": ["read_file","read_text_file","read_multiple_files","list_directory",
                    "directory_tree","search_files","get_file_info","write_file","edit_file"]
  }
},
"mcpTools": {
  "code": ["filesystem.read_text_file","filesystem.read_file","filesystem.list_directory",
           "filesystem.search_files","filesystem.write_file","filesystem.edit_file","harness.repo_map"],
  "plan": ["filesystem.read_text_file","filesystem.read_file","filesystem.list_directory","harness.repo_map"]
}
```

## 3. `.env` (variáveis do harness — separadas das do app)

```bash
HARNESS_PROVIDER=auto
HARNESS_BASE_URL=https://api.deepseek.com     # qualquer endpoint OpenAI-compatível
HARNESS_API_KEY=...                           # a credencial do modelo
HARNESS_MODEL=deepseek-v4-pro
```

O `ai` CLI lê o `.env` da **raiz do repo** (`ai-harness/dist/config/env.js: loadEnv(cwd)`).
O `.env` do app e o do harness podem ser o mesmo arquivo — as chaves são distintas.
Nunca commite o `.env` (o `.gitignore` do projeto já o ignora).

## 3.1 Segurança do alvo (`security.*`) — expansão agentic

O harness **nega por padrão** (deny-by-default): sem estes campos, comando fora da
whitelist é recusado, servidor MCP não declarado não é chamado e o subprocesso não
herda o ambiente inteiro. Todos são opcionais; o bloco `security` é validado com
`.strict()` (campo desconhecido é erro).

| Campo | O que declara |
| :--- | :--- |
| `security.commands` | comandos que o `execSafe` pode rodar, por id — `{ "test": { "argv": ["npx","vitest","run"] } }` (`{files}` é expandido) |
| `security.credentials` | credencial por consumidor — `{ "mcp:azure-devops": ["AZURE_DEVOPS_PAT"] }`; só isso chega ao filho |
| `security.baseEnv` | ambiente mínimo herdado (nomes de variáveis; sufixo `?` = opcional); default `BASE_ENV_DEFAULT` |
| `security.trustedBinaries` | binários confiáveis por perfil — `{ "kiro": ["~/.local/bin/kiro-cli"] }` |
| `security.failMode` | por classe crítica (`remote-write`, `destructive`, `exec`, `read`): `closed` (bloqueia) ou `open` |
| `security.sandbox` | `{ "mode": "enforce" \| "warn" \| "none", "chat": "required" \| "recommended" }` — o `bwrap` nos `spawn` e o lançador `ai ops chat-sandbox` |

MCP é **deny-by-default**: só existe o servidor declarado em `mcpServers` e a ferramenta
listada em `mcpTools` da etapa (whitelist por etapa; etapa sem lista = nenhuma).
Aprovar spec/plano é **TTY** — agente não aprova (`HARNESS_AGENT`, `CI` são recusados).

## 3.2 CLI de agentes (`agents.cli`) — o runtime `cli-agent`

O harness **não conhece** `cline`, `kiro-cli`, `claude` nem `codex`: o alvo declara o
CLI que quiser, e `ai run step --runner cli` / `ai build code --runner cli` executam
esse comando (um agente por tarefa).

```jsonc
"agents": {
  "cli": {
    "command": "cline",                                       // binário no PATH
    "args": ["--yolo", "--json", "-c", "{cwd}", "{prompt}"], // template
    "parser": "text",                                         // text | cline-json
    "timeoutMs": 1200000
  }
}
```

- Placeholders do `args`: `{prompt}` (systemPrompt + userTask), `{cwd}` (worktree da
  tarefa), `{model}` e `{provider}` (do contrato). Sem `{prompt}` no template, o prompt
  entra no fim.
- `parser: cline-json` lê o `run_result` (JSONL: texto/`usage`/duração); `text` usa o
  stdout.
- Sem `agents.cli` → `--runner cli` falha com o motivo (`agents.cli não declarado`).
- `--runner cline` continua como atalho do Cline (compatibilidade).

## 3.3 Provedor × modelo por etapa (Cline e Kiro)

`agents.byStage.<etapa>.model` é o **modelo por etapa** — é do harness e também
alimenta os agentes gerados. **Provedor** é outra coisa: um mesmo provedor serve
vários modelos (ex.: `openai-compatible` apontando para `api.deepseek.com` tem
`deepseek-v4-pro` e `deepseek-flash`).

| Quem | Modelo por etapa | Provedor por etapa |
| :--- | :--- | :--- |
| harness (`ai …`, plano interno) | `agents.byStage` | `provider` do contrato / `.env` (`HARNESS_BASE_URL`); opcional `providerByStage` |
| **Cline** (`.cline/agents/*.yaml`) | `modelId` ← `agents.byStage` | `providerId` ← **`clineProviderByStage`** (opcional) |
| **Kiro** (`.kiro/agents/*.json`) | `model` ← `agents.byStage` | o login/SSO do Kiro (não há por etapa) |
| Claude | — (o harness não gera agentes por etapa) | — |

**Um provedor por etapa (o mais simples)** — basta `agents.byStage` com os modelos
do provedor que o chat usa (ex.: os dois deepseek). Sem `clineProviderByStage`, o
YAML sai sem `providerId` e o agente **herda o provedor do chat**; também vale
declarar `clineProviderByStage` com o mesmo provedor em todas as etapas.

**Dois provedores por etapa** (ex.: Claude no julgamento + DeepSeek na mecânica):
declare `clineProviderByStage` (`spec…ship` → `anthropic`; `code…sync` →
`openai-compatible`) e, para o **modelo** de cada agente, `clineModelByStage`
(override do `modelId` do YAML por etapa — vence o `agents.byStage[etapa].model`):

```jsonc
"clineProviderByStage": { "spec": "anthropic", "code": "openai-compatible" },
"clineModelByStage":    { "spec": "claude-sonnet-4-6", "plan": "claude-sonnet-4-6" }
// etapas ausentes em clineModelByStage seguem o agents.byStage (ex.: deepseek-flash)
```

Sem `clineModelByStage`, o `modelId` sai do `agents.byStage[etapa]` — e o **nome
do modelo tem de existir no provedor escolhido** (Claude no `anthropic`, deepseek
no `openai-compatible`). Como `agents.byStage` é compartilhado com o harness
interno (que fala o endpoint do `.env`), usar Claude só no Cline pede o
`clineModelByStage`; sem ele, alinhe o modelo ao provedor do chat ou use um
provedor só.

## 4. A regra do guarda-chuva + o hook de sessão (gerados)

```bash
ai ops kiro sync-agents --emit    # só com Kiro: os agentes precisam existir antes
ai ops cline sync-agents --emit   # só com Cline: agentes + bloco ORQUESTRADOR (CLN-001)
ai ops cline check-agents         # gate do Cline (provider/model + bloco ORQUESTRADOR)
ai ops umbrella sync --emit
ai ops umbrella check
```

Gera:
- **a regra** em cada arquivo que o provedor lê (`.kiro/steering/harness-roteamento.md`,
  `.clinerules/harness-roteamento.md`, `.cursor/rules/harness-roteamento.mdc`,
  `CLAUDE.md`, `.github/copilot-instructions.md`, `AGENTS.md`);
- **os adaptadores de hook** (`.harness/hook.mjs` + `.clinerules/hooks/*`,
  o campo `hooks` dos agentes do Kiro (`.kiro/agents/harness-*.json`) com o agente padrão em
  `.kiro/settings/cli.json`, `.claude/settings.json` — ver
  [`hooks-de-sessao.md`](hooks-de-sessao.md));
- **no Cline (CLN-001)**: `.cline/agents/harness-<etapa>.yaml` (cada agente com
  `providerId` de `clineProviderByStage` e `modelId` do `byStage`) +
  `harness-orchestrator.yaml` + o bloco ORQUESTRADOR no `.clinerules/harness-roteamento.md`
  (o chat lê no system prompt, custo 0, e delega antes de responder). Sem
  `clineProviderByStage`, o agente herda o provedor do chat (modo 1-provedor preservado).
  Para `--system` customizado: `cline -s "$(ai ops cline orchestrator-prompt)"`.

Re-rodar é idempotente (marcadores/mesclagem). **Nunca edite** esses arquivos à mão.

## 5. Documentos do projeto

| Arquivo | Conteúdo |
| :--- | :--- |
| `AGENTS.md` | regras duráveis do projeto (o harness anexa ao system prompt) |
| `docs/debitos-tecnicos.md` | o que foi adiado de propósito e por quê |
| `spec/<ID>-<slug>/requisito.md` | requisitos e critérios de aceite (`ai spec review`) |

## 6. Gate de onboarding (a prova de que está 100%)

| Passo | Comando | Esperado |
| :--- | :--- | :--- |
| 1. provedor | `ai ops doctor` | o provedor declarado no repositório, com origem `.harness/context.json` (`kiro` quando o repositório usa só o Kiro; com `openai`, também o modelo) |
| 2. regra + hooks | `ai ops umbrella check` | `ok` (avisos para provedor sem hook são normais) |
| 3. ferramentas | `ai build code <T> "…" --spec <ID> --dry-run` | `mcpServers=1 mcpTools=N` (N > 0) |
| 4. implementa | `ai build code <T> "…" --spec <ID>` | `toolCalls ≥ 1` e o arquivo mudou |
| 5. prontidão | `ai verify ready` | o `verification.readiness.command` passa |
| 6. monitor | sessão nova no provedor → `curl http://127.0.0.1:3000/api/events` | cresce (`squad=chat`) |

## 7. Sinais de configuração errada

| Sintoma | Causa provável |
| :--- | :--- |
| `ai ops doctor` → `Provider: kiro` num repositório que deveria usar outro endpoint, e `ai build code` trava | faltam `provider` no `context.json` e `HARNESS_*`/`OPENAI_*` no `.env` do repo |
| `ai ops doctor` avisa "Endpoint do ambiente ignorado" | o `context.json` fixa `kiro` e há `OPENAI_*` no ambiente; é esperado. Para usar o endpoint, mude o `provider` |
| `mcpServers=0` no `--dry-run` | `.harness/context.json` sem `mcpServers` (ou JSON inválido — comentário/vírgula) |
| `toolCalls: 0` e resposta com `<tool_calls>`/DSML em texto | provider sem tool-calling ou sem tools (`mcpTools` vazio para a etapa) |
| nada aparece no dashboard enquanto interage no chat | falta o hook no lugar que o provedor lê: rodar `ai ops umbrella sync --emit` e `ai ops umbrella check` |
| no Kiro CLI nada aparece mesmo com o `check` verde | a sessão está num agente sem hooks (ex.: `kiro_default`): declare `umbrella.defaultAgent`, rode o `sync` e abra sessão nova; `/hooks` no chat mostra o que carregou |
| `umbrella check` reprova "provedor sem arquivo" | rodar `ai ops umbrella sync --emit` |
| hook não dispara numa sessão já aberta | hooks são lidos no início da sessão — abra sessão nova |

## 8. Provedores sem hook de sessão

Cursor, Copilot e Codex **não têm** mecanismo de hook: neles o guarda-chuva é só
a regra (prosa) — `ai ops umbrella check` avisa, não reprova. Para o acionamento
automático, o provedor precisa ter hook de sessão (Cline, Kiro, Claude).
