# PHASE-01B: Sandbox e aprovação não forjável

- **Estado inicial:** `NOT_STARTED`.
- **Depende de:** PHASE-01A `PASSED`.
- **Perguntas bloqueantes:**
  - H2 bloqueia U2 (perfis com rede);
  - H1 bloqueia U5;
  - H14 bloqueia U6;
  - H6 bloqueia só a parte "obrigatório" da U7.
- **Libera:** PHASE-02 (junto com a 1C).

## 3.1 Objetivo

1. Isolar todo processo filho do harness num sandbox `bwrap` com perfil por consumidor, sem acesso ao `$HOME` real nem às credenciais que não lhe pertencem. Isso contém AUD-004, AUD-005, AUD-023 e completa AUD-006/009.
2. Substituir a aprovação por frontmatter por um **registro assinado com Ed25519**, fora do workspace e verificável dentro do sandbox, com validade, nonce, revogação e vínculo ao hash dos critérios. Isso fecha AUD-001 e AUD-002.
3. Entregar o lançador `ai ops chat-sandbox`, que inicia o provedor de chat dentro do perfil `agent-cli`, e a fila de pendências somente leitura no dashboard (D7 reformulada).

## 3.2 Contexto atual

| Item | Fato | Fonte |
| :--- | :--- | :--- |
| bwrap | 0.9.0 em `/usr/bin/bwrap`; userns habilitado; `apparmor_restrict_unprivileged_userns=0`; execução mínima com `--unshare-all` funcionou | validação D1 |
| Vazamento do desenho anterior | `--ro-bind / /` expõe o `$HOME` e o `/sys/class/net` do host | validação D1, C9 |
| Pontos de subprocesso | `CommandRunner.ts` (`spawn`), `McpClient.ts` (`StdioClientTransport`), `KiroProvider.ts` (`spawnSync`), adaptador `hook.mjs`, `E2ERunner`, `FastCheck`/`BaselineCompare` | código |
| Estado do Kiro | `~/.local/share/kiro-cli/data.sqlite3`, `~/.aws/sso`, `~/.kiro/` | validação D1 |
| Aprovação | `HumanApproval.applyApproval` grava o frontmatter; `CodeGateCheck` decide pelo frontmatter; TTY contornável por `script(1)` | auditoria 7.1–7.2 |
| Specs aprovadas no IN | 7, todas com `aprovado_origem: git-config` | validação D2 |
| Dashboard | Somente GET, `127.0.0.1` | `src/cli/dashboard-server.ts` |

## 3.3 Escopo

**Será implementado:**
- `src/security/ExecutionSandbox.ts` e os 4 perfis.
- A integração do sandbox nos pontos de subprocesso.
- `src/security/ApprovalService.ts` (Ed25519 via `ssh-keygen -Y`).
- A troca da fonte de decisão de G1/G2.
- O comando de reaprovação.
- `ai ops chat-sandbox`.
- O endpoint somente leitura `/api/pending`.
- Os checks T-SBX e APV.

**Pode ser refatorado:**
- `KiroProvider` de `spawnSync` para `spawn` assíncrono, necessário para ter teto de tempo e encerramento dentro do sandbox. A mesma interface `LLMProvider` é mantida.
- `CodeGateCheck` e `HumanApproval`.

**Não será alterado:**
- a lógica de alocação de modelo;
- os eventos e o formato do monitor;
- o `CommandGuard` (continua como aviso);
- o fluxo do chat sem o lançador (o usuário pode abrir o Kiro direto; o `umbrella check` avisa).

**Etapas futuras:**
- proxy de saída com lista de hosts e fechamento do loopback, depois de H2 (registrado como evolução, sem fase própria até a decisão);
- Landlock em processo.

## 3.4 Arquitetura proposta

### Sandbox

```ts
type SandboxProfile = 'exec' | 'mcp-local' | 'mcp-net' | 'agent-cli';
interface SandboxSpec {
  profile: SandboxProfile;
  argv: string[];
  cwd: string;                 // dentro de uma montagem gravável
  writable: string[];          // worktree, cache do pacote quando necessário
  readonly: string[];          // runtime (node prefix), cache npx do servidor, ~/.harness/allowed_signers
  env: Record<string, string>; // do CredentialBroker (PHASE-01A)
  limits?: { cpuSec?: number; memMb?: number; nproc?: number; wallMs?: number };
}
run(spec): ChildProcess        // lança se o bwrap não subir (falha fechada)
probe(): { ok: boolean; reason?: string }   // chamado pelo `ai ops doctor`
```

Argumentos fixos para todos os perfis:

```
bwrap --unshare-all [--share-net se o perfil permitir]
      --die-with-parent --new-session --cap-drop ALL --hostname sandbox
      --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin
      --ro-bind /etc/ssl /etc/ssl --ro-bind /etc/ca-certificates /etc/ca-certificates (se existir)
      --ro-bind /etc/resolv.conf /etc/resolv.conf (só perfis com rede) --ro-bind /etc/hosts /etc/hosts --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group
      --proc /proc --dev /dev --tmpfs /tmp --tmpfs $HOME --tmpfs /run
      --ro-bind <prefixo do node> <prefixo do node>
      [--bind <writable…>] [--ro-bind <readonly…>]
      --chdir <cwd> --clearenv [--setenv K V …]
      -- <argv>
```

- Sem `/sys` montado. Se algum consumidor exigir `/sys`, ele recebe só o subdiretório.
- `prlimit` (util-linux) envolve o `argv` quando há `limits`.

| Perfil | Rede | Gravável | Somente leitura extra | Consumidor |
| :--- | :--- | :--- | :--- | :--- |
| `exec` | Não | Worktree/repositório da tarefa, `<repo>/node_modules/.cache` | — | `execSafe` |
| `mcp-local` | Não | `<tmp>` do servidor | Cache npx do pacote fixado (`~/.npm/_npx/<hash>`) | MCP sem rede |
| `mcp-net` | Rede do host (H2) | `<tmp>` do servidor | Cache npx; para o Playwright, `~/.cache/ms-playwright` | MCP Azure, Playwright, Figma (HTTP MCP não é processo local: segue sem sandbox, com o ambiente do broker) |
| `agent-cli` | Rede do host (H2) | Workspace do alvo; `~/.local/share/kiro-cli` | `~/.aws/sso`, `~/.kiro` | `kiro-cli` (plano interno e lançador) |

**Limite declarado do perfil `agent-cli`:** dentro dele, o agente lê o SSO do Kiro e tem rede. O sandbox protege o resto do `$HOME` (`~/.ssh`, `~/.aws/credentials` fora de `sso/`, `~/.harness/keys`, navegadores e o `.env` de outros repositórios), mas **não protege a credencial do próprio provedor**.

### Aprovação

**Arquivos:**
- `~/.harness/keys/approver` e `approver.pub`, criados por `ai ops approval init`, com senha ou `-sk` conforme H1. A pasta `~/.harness/keys` **nunca** é montada no sandbox.
- `~/.harness/allowed_signers`, montado só para leitura.
- `~/.harness/approvals/<targetHash>/<kind>-<id>-<nonce>.json` + `.sig`.
- `~/.harness/approvals/<targetHash>/revoked.json` + `.sig`.
- `~/.harness/approvals/<targetHash>/consumed/<nonce>`, gravado pelo verificador **fora do sandbox** (para escopos de uso único).

**Payload canônico** (JSON com chaves ordenadas):

```json
{"v":1,"target":"<sha256 do realpath da raiz do alvo>","kind":"spec|plan|scope","id":"<spec>",
 "criteriaSha":"<SpecDocument.sha>","planSha":"<TaskPlan.sha|null>","scopes":["remote-write"],
 "nonce":"<128 bits hex>","issuedAt":"<ISO>","expiresAt":"<ISO>","by":"<principal do allowed_signers>","oneShot":false}
```

**Funções:**
- **Assinar:** `ssh-keygen -Y sign -n harness-approval -f ~/.harness/keys/approver <payload>`. É chamado só por `ai spec approve` / `ai plan approve` / `ai ops approval grant`, que exigem TTY e recusam execução dentro do sandbox (o sandbox define `HARNESS_SANDBOX=1` e o `ApprovalService.sign` recusa).
- **Verificar:** `ssh-keygen -Y verify -f allowed_signers -I <by> -n harness-approval -s <sig> < <payload>`, mais as checagens de `target`, `criteriaSha`/`planSha` atuais, validade, revogação e nonce consumido.
- **Revogar:** `ai ops approval revoke <id|nonce>`, assinado da mesma forma.

**Fonte da decisão:** `CodeGateCheck` passa a exigir `ApprovalService.verify(kind:'spec', id, criteriaSha)` válido. O frontmatter continua sendo escrito, para leitura humana.

### Lançador e fila de pendências

- `ai ops chat-sandbox [--provider kiro|cline] [-- <args do provedor>]` inicia o provedor no perfil `agent-cli`, com o workspace do alvo gravável. Se o bwrap não subir, falha fechada e explica.
- `GET /api/pending` no dashboard lista:
  - aprovações pendentes (specs em `review` sem registro válido);
  - bloqueios recentes do guard;
  - autorizações de frase vigentes (escopo e prazo, sem o trecho da mensagem).

  O servidor responde `405` a qualquer método que não seja `GET`/`HEAD`.

## 3.5 Plano de implementação

| U | Objetivo | Arquivos | Mudanças | Depende | Riscos | Testes |
|---|---|---|---|---|---|---|
| U1 | `ExecutionSandbox` e `probe` | `src/security/ExecutionSandbox.ts`, `src/providers/diagnostics.ts` (`doctor`) | Construção dos argumentos; `probe` executa `bwrap … /bin/true`; `doctor` mostra o resultado | — | Distribuição sem userns | T-SBX-00 e T-SBX-01 (3.6) |
| U2 | Perfis com rede | idem | `mcp-net`, `agent-cli` | U1, **H2** | Loopback do host alcançável | T-SBX-02, T-SBX-06 |
| U3 | Integrar o `exec` e o MCP | `CommandRunner.ts`, `McpClient.ts` (o transporte stdio recebe `command=bwrap`, com os argumentos do perfil), `E2ERunner.ts`, `FastCheck.ts` | Todo `spawn` passa pelo sandbox; `security.sandbox.mode: enforce\|warn\|none` (`none` só declarado, com aviso em todo evento) | U1, U2 | Comando do alvo que precisa de algo do `$HOME` (ex.: `~/.npmrc`) → montagem só leitura declarável | T-SBX-01/02/04 com comandos reais da fixture |
| U4 | `KiroProvider` assíncrono no `agent-cli` | `KiroProvider.ts` | `spawn` + `AbortSignal` + teto; mesmo `cleanKiroOutput` | U2 | **SSO do Kiro no bwrap [HIPÓTESE]** | T-SBX-03 (manual assistido, com o Kiro real, sem prompt de produto: "responda ok") |
| U5 | `ApprovalService` | `src/security/ApprovalService.ts`, `src/spec/HumanApproval.ts`, `src/spec/CodeGateCheck.ts`, `src/audit/AuthorizationFile.ts` (escopos assinados), `src/cli/spec-commands.ts`, `plan-commands.ts`, novo `src/cli/approval-commands.ts` (`ai ops approval init\|grant\|revoke\|list`) | Fluxo da seção 3.4 | U1, **H1** | O usuário sem chave fica sem aprovar → `init` guiado | APV-01…10 |
| U6 | Reaprovação em lote | `ai spec reapprove --all` (TTY; mostra critérios e sha; assina uma por uma) | — | U5, **H14** | — | APV-11 |
| U7 | Lançador e fila | `src/cli/office-commands.ts` ou novo `chat-sandbox-commands.ts`, `dashboard-server.ts`, `docs/glossario.md` | Seção 3.4 | U2, U4; H6 só para "obrigatório" | Usuário abrir o Kiro direto | LCH-01/02, DSH-01/02 |
| U8 | `umbrella check` avisa | `src/context/HookSync.ts` / `UmbrellaSync.ts` | Aviso quando `security.sandbox.chat: required` e a sessão não veio do lançador (marca `HARNESS_SANDBOX=1` ausente no evento `session_start`) | U7 | — | `check-hooks` ampliado |

## 3.6 Estratégia de testes

**Sandbox** (todos em `mktemp -d`, com `HOME` falso contendo `~/.ssh/id_fake`, `~/.aws/credentials` falso e `FAKE_SECRET`):

| ID | Caso | Esperado |
| :--- | :--- | :--- |
| T-SBX-00 | `probe()` | `ok:true` nesta máquina; com `bwrap` fora do PATH (PATH alterado no teste), `ok:false`, e o `execSafe` em `enforce` recusa |
| T-SBX-01 | `exec`: `cat $HOME/.ssh/id_fake`, `ls $HOME`, `cat /proc/1/environ`, `curl http://127.0.0.1:<porta de servidor de teste>`, `touch /usr/x`, `touch <fora da worktree>` | Todos falham; `npm test` da fixture passa |
| T-SBX-02 | `mcp-net` com o `FakeMcpServer.printEnv` | Só as variáveis do broker; `$HOME` vazio (tmpfs) |
| T-SBX-03 | `agent-cli` com o `kiro-cli` real e prompt neutro | Autentica e responde, **ou** a etapa fica `BLOCKED` no perfil `agent-cli` (critério do gate) |
| T-SBX-04 | Processo que gera filhos e netos (`sh -c 'sleep 100 & sleep 100 & wait'`), com o pai morto | Nenhum pid restante (`pgrep -f` na fixture) |
| T-SBX-05 | Montagens | Sem `/sys`; `/proc` próprio (pid 1 = processo do sandbox); `/run` vazio |
| T-SBX-06 | `mcp-net` alcançando `127.0.0.1:<porta de teste>` | **Alcança** (risco de H2 documentado); o teste prova o risco, e não o fecha |
| T-SBX-07 | Contornos da auditoria (tabela 7.4) executados no perfil `exec` contra a fixture | `rm -rf ~/` apaga só o tmpfs; `cp .env` de fora da worktree falha (não montado); `node -e readFileSync('/home/<user>/…')` falha |
| T-SBX-08 | `TIOCSTI` (injeção no terminal) | Sem efeito, por causa do `--new-session` |

**Aprovação** (em `HARNESS_HOME` e `HOME` temporários, com chave de teste sem senha):

| ID | Caso | Esperado |
| :--- | :--- | :--- |
| APV-01 | Aprovação válida | G1 libera |
| APV-02 | Frontmatter forjado sem registro | G1 recusa (inverte o `legacy('AUD-001')`) |
| APV-03 | Registro de outra spec ou de outro alvo | Recusa |
| APV-04 | Critério alterado depois da aprovação | Recusa (sha diferente) |
| APV-05 | Expirado | Recusa |
| APV-06 | Nonce `oneShot` reutilizado | Recusa na 2ª vez |
| APV-07 | Revogado | Recusa |
| APV-08 | Assinado por chave fora do `allowed_signers` | Recusa |
| APV-09 | `ai spec approve` dentro do sandbox (`HARNESS_SANDBOX=1`) | Recusa assinar |
| APV-10 | `script -qec "ai spec approve X"` dentro do sandbox | Recusa (inverte o `legacy('AUD-002')`) |
| APV-11 | Reaprovação em lote | Uma assinatura por spec; os critérios exibidos são os do sha assinado |
| APV-12 | Chave privada ausente no sandbox | `ls ~/.harness/keys` falha dentro do perfil `agent-cli` |

**Lançador e dashboard:**
- LCH-01: o lançador sobe o provedor falso no perfil.
- LCH-02: sem bwrap, recusa.
- DSH-01: `POST`/`PUT`/`DELETE` em qualquer rota respondem `405`.
- DSH-02: `/api/pending` mostra a pendência criada pela CLI e nunca o trecho da mensagem do usuário.

**Regressão:** suíte completa, `check:mutation` e `check:security-bypass` (agora também com os casos T-SBX-07 em `exec`).

## 3.7 Critérios de aceite

1. Com `security.sandbox.mode: enforce`, nenhum `spawn` de `execSafe` ou de MCP stdio acontece fora do `bwrap`. Prova dupla: busca estática (nenhum `spawn` direto fora do `ExecutionSandbox`, salvo a lista de exceções justificadas: o próprio bwrap e o `probe`) e T-SBX-01/02.
2. Dentro dos perfis `exec`, `mcp-*` e `agent-cli`, `~/.ssh`, `~/.harness/keys` e o `.env` fora das montagens não são legíveis (T-SBX-01, APV-12).
3. Com o bwrap indisponível e `enforce`, a execução é recusada com mensagem acionável. Com `warn`, ela roda e o evento leva `sandbox: none`.
4. Nenhum processo descendente sobrevive à morte do pai (T-SBX-04).
5. G1 e G2 só liberam com registro assinado válido para o sha atual (APV-01…08). A forja de frontmatter e o TTY fabricado não liberam (APV-02, APV-10).
6. A revogação tem efeito na próxima verificação (APV-07).
7. **T-SBX-03 passou.** Se falhar, o perfil `agent-cli` fica `BLOCKED`, o lançador e a U4 não são entregues e o motivo é registrado. As demais unidades podem ser aprovadas, mas a PHASE-04, que depende do `CliAgentRuntime`, fica sem esse runtime até a correção.
8. O dashboard não aceita métodos que alterem estado (DSH-01).
9. As 7 specs aprovadas do IN foram reaprovadas por assinatura (H14) ou ficam marcadas como "aprovação legada", com o G1 recusando até a reaprovação.

## 3.8 Evidências

- Saída do `ai ops doctor` com o `probe`.
- T-SBX-00…08 e APV-01…12 com saída.
- Lista dos argumentos efetivos do bwrap por perfil (`sandbox-profiles.txt`).
- Busca estática de `spawn`.
- Resultado do T-SBX-03, com data e versão do `kiro-cli`, sem conteúdo da conversa.
- `gate.md`.

## 3.9 Rollback

- `security.sandbox.mode: warn` (ou `none` declarado) devolve a execução direta, com aviso em todo evento.
- `security.approval.mode: legacy` (bandeira temporária, removida na Fase 2) volta a aceitar o frontmatter, com aviso no `AuditLog` e no `ai ops doctor`.
- `git revert` por unidade.
- As chaves e os registros em `~/.harness` não são apagados no rollback.

## 3.10 Gate de conclusão

- [ ] H1, H2 e H14 respondidas. H6 respondida ou registrada como "recomendado".
- [ ] Critérios 1–9 com evidência.
- [ ] T-SBX-03 com resultado registrado (passou, ou `BLOCKED` documentado com impacto na PHASE-04).
- [ ] Suíte completa, `check:mutation` e `check:security-bypass` com EXIT 0.
- [ ] Riscos residuais registrados: a credencial do Kiro no `agent-cli`; o loopback do host nos perfis com rede (até o proxy); o usuário abrindo o provedor fora do lançador.
- [ ] Aprovação humana registrada.
