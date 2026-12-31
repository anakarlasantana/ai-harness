# ai-harness

Harness **multi-agente universal** em TypeScript/Node: automatiza a esteira de
desenvolvimento ponta a ponta (`plan → code → qa → rework → sync`) aplicando
**contexto mínimo** e economia obsessiva de tokens (inspirado no Kiro V5 /
Ponytail), com **loop ReAct autônomo + MCPs** e **dashboard visual local**.

## Documentação (mapa)

O detalhe de cada parte vive em `docs/` e na expansão em `spec/EVOLUCAO-AGENTIC/`:

| Preciso de | Vá para |
| :--- | :--- |
| índice dos docs | [docs/README.md](docs/README.md) |
| **arquitetura atual + diagrama** | [docs/arquitetura.md](docs/arquitetura.md) |
| comandos e termos (fonte única) | [docs/glossario.md](docs/glossario.md) |
| ciclo de auditoria | [docs/auditoria.md](docs/auditoria.md) |
| prontidão e ponta-a-ponta | [docs/verificacao-e-testes.md](docs/verificacao-e-testes.md) |
| esteira de requisitos (G1/G2) | [docs/esteira-de-requisitos.md](docs/esteira-de-requisitos.md) |
| fluxo de correção (RW) | [docs/fluxo-de-rework.md](docs/fluxo-de-rework.md) |
| memória de erros (lições) | [docs/memoria-de-erros.md](docs/memoria-de-erros.md) |
| hooks de sessão (Kiro/Cline/Claude) | [docs/hooks-de-sessao.md](docs/hooks-de-sessao.md) |
| monitoramento e escritório 3D | [docs/monitoramento-e-office.md](docs/monitoramento-e-office.md) |
| como configurar o harness num repositório | [docs/como-configurar-um-repositorio.md](docs/como-configurar-um-repositorio.md) |
| contrato do alvo (exemplo) | [.harness/context.json.example](.harness/context.json.example) |
| **evolução agentic — portal** | [spec/EVOLUCAO-AGENTIC/README.md](spec/EVOLUCAO-AGENTIC/README.md) |
| progresso da expansão | [spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md](spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md) |
| encerramento e ressalvas | [docs/implementation-evidence/FINAL/closure.md](docs/implementation-evidence/FINAL/closure.md) |

## Instalação

```bash
cd ai-harness
npm install
npm run build
npm link          # expõe o binário global "ai"
```

## Antes de usar num repositório (obrigatório)

1. Declare o provedor do repositório em `.harness/context.json` (`"provider": "kiro"`,
   `"openai"` ou `"claude"`). Ele vence as variáveis de ambiente; confira com `ai ops doctor`.
2. Rode `ai ops umbrella sync --emit` e depois `ai ops umbrella check`. Sem isso o
   Kiro/Cline/Claude não acionam o harness. Abra uma sessão nova do chat em seguida.

Detalhes em [docs/como-configurar-um-repositorio.md](docs/como-configurar-um-repositorio.md).

## Uso (na raiz do SEU repositório)

```bash
ai spec   new|review|approve|list   # levantar e aprovar a spec (gate humano)
ai plan   create <specId>      # desenho + tarefas (waves)     [fase D]
ai build  code <taskId> "<instrução>" --spec <ID>  # implementação (exige G1; G2 se houver risco)
ai build  review|simplify|ship|design|webperf|debug <taskId>
ai verify ready|api|proofs     # prontidão, persona de API e rastreio CA -> prova
ai verify e2e [--journey nome] # jornadas ponta-a-ponta + digest
ai fix    <rwId> [--verificar] # conduz um rework (fronteira, branch, veredito)
ai ops    dashboard|doctor|models|index
```

A superfície é a de [docs/glossario.md](docs/glossario.md) — fonte única; `npm run
check:cli` reprova quando o CLI e o glossário divergem. Os nomes antigos
(`ai code`, `ai qa`, `ai e2e`, `ai doctor`, …) continuam funcionando, escondidos e
com aviso de depreciação.

Flags comuns: `--provider kiro|openai|claude` · `--templates <path>` ·
`--dry-run` · `--json` · `--max-iterations <n>` · `--mcp-from-kiro`.

Diagnóstico: `ai ops doctor [--probe]` · `ai ops models`.

## Auditoria de demanda (o ciclo completo)

O harness conduz a auditoria e entrega **laudo com portão** — tudo determinístico
(0 crédito de modelo). A política é do alvo; o algoritmo é daqui.

```bash
# na raiz do SEU repositório
ai verify audit <ID> --branch --iteration '<Iteration Path>'   # exit 3 = não audite
ai verify audit <ID> --impact --repo <repo>                   # base = sprint mais próxima
#   (o agente escreve .harness/audit/<ID>/plano-testes.md, card.json, achados.json)
ai verify audit <ID> --plan                                   # CT × requisito × card × impacto
ai verify audit <ID> --run                                    # 3 rodadas, isoladas por CT
ai verify audit <ID> --visual-matrix                          # matriz + medição de pixel
ai verify audit <ID> --laudo                                  # laudo no formato do alvo
ai verify audit <ID> --gate                                   # exit 1 = não terminou
ai verify audit <ID> --state                                  # estado da demanda
```

**Nenhum PASS sem artefato.** O resultado de cada CT vem de
`resultado-ct.json` (execução real); ausência ⇒ `⏭️ INCONCLUSIVO`. Achados vêm
de `achados.json` + o que a medição detecta. Critério do card sem CT no plano é
pendência. Detalhes em [docs/auditoria.md](docs/auditoria.md).

### O que o harness mede sozinho

| Medição | O que garante |
| :--- | :--- |
| mapa de impacto | diff → quem chama (call-site) → controller → rota → tela; ruído agrupado |
| branch × sprint | a branch auditada é a que será entregue |
| orçamento | 3 rodadas por auditoria; só conta execução que rodou teste |
| matriz visual | captura em claro **e** escuro, largura menor, inspeção declarada |
| pixel | tema coerente com o nome, tema realmente aplicado, região clara no escuro |
| portão | 10 famílias de pendência; `n/a <item>: <motivo>` como dispensa explícita |

### O que ele deliberadamente **não** faz

- **não interpreta a imagem** — mede luminância e regiões; contraste "feio" é de quem olha;
- **não interrompe tool call** — julga (`--expectations`, exit 2); quem bloqueia é o hook do alvo;
- **não publica nada** — o resumo para o card é rascunho.

## Evolução agentic (a expansão)

Além do ciclo clássico, o harness ganhou o **runtime de agentes** — diagrama da
arquitetura atual em [docs/arquitetura.md](docs/arquitetura.md) (§0) e specs em
[spec/EVOLUCAO-AGENTIC/README.md](spec/EVOLUCAO-AGENTIC/README.md):

- **execução por grafo**: `ai run start <trace> <spec> --supervisor auto [--parallel N]` →
  `ai run step <trace>` · `status` · `resume` · `cancel` · `rollback` — grafo de tarefas
  (`PlanToGraph`/`TaskGraph`, deps/waves), **worktree por tarefa**, verificação (diff no
  escopo), relatório consolidado (`consolidated.json`); a jornada e2e determinística é
  `check-agentic-journey`;
- **quem executa**: `--runner stage` (plano interno) · `--runner cline` · **`--runner cli`**
  — o CLI que o alvo declarar em `agents.cli` (cline, kiro-cli, claude, codex…);
- **política do alvo para agentes e segurança**: `agents.limits`
  (`maxParallel`/`maxAttemptsPerTask`/`maxDepth`/`maxAgentsPerTrace`), `security.*`
  (sandbox bwrap, credenciais, comandos, failMode), MCP deny-by-default, aprovação
  humana TTY (`ai ops approval init|grant|revoke|list`);
- **carga de testes da expansão**: `npm run validate:expansion` (fases 2–6 +
  transversais: security-bypass, coverage-ratchet, mutation).

Estado das etapas, gates, desvios e ressalvas: [spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md](spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md)
e [docs/implementation-evidence/FINAL/closure.md](docs/implementation-evidence/FINAL/closure.md).

## Qualidade do proprio harness

```bash
npm run check   # build + typecheck + paridade CLI x docs/glossario.md
```

O hook de commit roda o mesmo comando. Instale uma vez:

```bash
git config core.hooksPath .githooks
```

A superficie do CLI e' a de [docs/glossario.md](docs/glossario.md) — comando
visivel que nao esteja la (ou o contrario) reprova o check.

## Provedores

O harness separa **wire format** (como falar) de **endpoint** (com quem falar).
Só o wire format vem do app; endpoint e credencial são genéricos.

| Wire format | Transporte | Credencial |
|---|---|---|
| **openai** | `chat/completions` — serve OpenAI, Groq, DeepSeek, OpenRouter, Together, Mistral, Cerebras, Ollama `/v1` | `HARNESS_API_KEY` (dispensável em Ollama) |
| **claude** | Messages API (`x-api-key`) | `HARNESS_API_KEY` ou `ANTHROPIC_API_KEY` |
| **kiro** | CLI local (`kiro-cli-chat`) herdando SSO | **nenhuma** |

Trocar de provedor = trocar 3 linhas no `.env`:

```bash
HARNESS_BASE_URL=https://api.deepseek.com
HARNESS_API_KEY=sk-...
HARNESS_MODEL=deepseek-chat
```

Infraestrutura de endpoint:

- `/v1` é anexado quando ausente e um sufixo `/v1/chat/completions` colado é
  removido (`src/providers/url.ts`).
- Nomes de modelo são qualificados por vendor conforme o endpoint
  (`qwen3-32b` → `qwen/qwen3-32b` só no Groq/OpenRouter) — `src/providers/modelSlug.ts`.
- Erros de transporte (ex.: `Premature close`) e `429` têm retry com backoff;
  `401/402/404` falham na hora com mensagem acionável —
  `src/providers/RetryPolicy.ts`.
- `HARNESS_MODEL_FALLBACKS` define modelos de reserva: o orquestrador troca de
  modelo em vez de abortar a task.

Precedência do wire format: `--provider` > `.harness/context.json` >
`HARNESS_PROVIDER` (`auto` = inferir do endpoint) > `kiro`.

Precedência do endpoint: `HARNESS_BASE_URL`/`HARNESS_API_KEY`/`HARNESS_MODEL` >
`OPENAI_*` > `ANTHROPIC_*` > `KIRO_*`.

Fluxo projetado: não há nada específico de uma aplicação no harness. O que muda por
app é o **contexto** que ele publica (`.harness/`) — contrato em
[docs/verificacao-e-testes.md](docs/verificacao-e-testes.md), a esteira de
requisitos em [docs/esteira-de-requisitos.md](docs/esteira-de-requisitos.md) e a
correção em [docs/fluxo-de-rework.md](docs/fluxo-de-rework.md).

## Pasta de Contexto Local (`.harness/`)

Coloque na raiz do seu repositório:

```
.harness/
├── context.json        # provider, regras, comandos, MCP, verificação (e2e)
├── instructions.md     # guias de estilo — anexados ao System Prompt
├── tasks/<id>.json     # memória episódica (gerada automaticamente)
└── tests/<runId>/      # digest de cada execução de `ai verify e2e` (gerado)
```

Veja `.harness/context.json.example` e `.harness/instructions.md.example`. Se não
houver `instructions.md`, o harness usa o **`AGENTS.md`** da raiz (padrão
cross-tool) — uma regra, um arquivo.

## Contexto mínimo

- `steering/core.md` (regra do Ponytail) é **sempre** carregado.
- O restante entra **sob demanda por stage** (persona + skills específicas).
- Templates embarcados em `templates/kiro-v5/` (pode sobrescrever via
  `--templates` ou `KIRO_TEMPLATES_PATH`).

## Loop ReAct + MCP

O orquestrador sobe os servidores MCP do app, expõe suas ferramentas ao modelo,
intercepta *tool calls*, executa-as localmente e realimenta o modelo — até 8
iterações por tarefa (configurável). Subprocessos MCP são encerrados de forma
**antizumbi** (SIGTERM→SIGKILL síncronos) ao final.

## Robustez

- Escrita da memória **atômica e serializada** (fila por task) — sem corrupção.
- Clip inteligente de erros (primeiras 50 + últimas 100 linhas).
- Execução de comandos sem shell + whitelist + timeout.

## Monitor 3D (`agent-office-3d`)

A tela de monitoramento é o **[agent-office-3d](https://github.com/vitormenoli/agent-office-3d)**
(MIT): escritório 3D em `http://127.0.0.1:4317/#/office`, alimentado pelos eventos do harness.

```bash
npm run office:setup   # clona vendor/agent-office-3d, instala, builda o servidor e cria ~/.agent-office-3d/config.json
ai ops dashboard       # sobe o office (4317) + a API/SSE do harness (3000)
```

`ai ops dashboard` sobe o **office** (4317) e a **API/SSE do harness** (3000). A home em `/`
**redireciona** para o office (`302 → http://127.0.0.1:4317/#/office`); com o office fora do ar
mostra uma página mínima. `--no-office` desliga o redirect. A API continua em 3000:
`GET /events` (SSE), `GET /api/events` (replay), `GET /api/projects`, `GET /api/now` (painel
"Agora"), `GET /api/timeline?trace=<id>`, `GET /api/traces`.

A ponte `src/monitor/OfficeBridge.ts` traduz o `AgentEvent` do harness para o payload do adapter
`claude-code` do office (`POST /api/events/claude-code`, token de `~/.agent-office-3d/config.json`)
e é fire-and-forget (0 crédito, nunca bloqueia). `HARNESS_OFFICE_DISABLED=1` desliga a ponte.
Com o adapter `harness` (`npm run office:setup` gera `vendor/agent-office-3d/dist-server/harness-server.mjs`),
o office mostra **a etapa** no nome (`code`, `qa`, …), a **persona** como role, o **modelo real** por
agente e `currentTask = <demanda> · <etapa>`; `ai ops office state` imprime o que está exibido e
reprova fidelidade quebrada. A UI antiga (Harness HQ embutido), os assets `vendor/models/` e a
dependência `three` saíram.
