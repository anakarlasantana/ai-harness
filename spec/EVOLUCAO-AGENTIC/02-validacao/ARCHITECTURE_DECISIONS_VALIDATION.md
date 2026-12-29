# Validação das Decisões Arquiteturais do ai-harness

- **Base:** `ai-harness`, commit `2906edb` (`main`). Alvo de referência: `/home/sn-387116/Documents/IN`.
- **Data:** 29/12/2026.
- **Documentos lidos:**
  - `../01-auditoria/AGENTIC_HARNESS_AUDIT.md`;
  - `../03-plano/ARCHITECTURE_EVOLUTION_PLAN.md`;
  - `SECURITY_REMEDIATION_PLAN.md`, que **não existe** (o `ls` na raiz retornou "No such file").
- **Estado do Git no início e no fim:** `main` sem alterações rastreadas. Há três arquivos não versionados: os dois relatórios anteriores e este.
- **Modo:** somente leitura. Nenhum código, configuração ou dependência foi alterado, e nada foi instalado. Também não houve commit, branch nem operação remota.
- **Execuções feitas:**
  - um `bwrap` mínimo (`/bin/true` e um `sh` que só lista interfaces e tenta escrever em `/usr` com o raiz somente leitura);
  - um check existente com `NODE_V8_COVERAGE` apontando para diretório temporário;
  - `npm ls`, `npm audit --json` e `npm view`, só para leitura do registro;
  - `ai ops cost --kiro --json`, que só lê as sessões do Kiro.
- **Conflito de interesse:** os dois documentos anteriores foram escritos pelo mesmo agente que escreve este. Por isso, a seção 8.1 lista os pontos em que **este documento contradiz o plano anterior**.

## Legenda

| Marca | Significado |
| :--- | :--- |
| **[FATO]** | Verificado nesta execução (comando, leitura de código ou de arquivo) |
| **[HIPÓTESE]** | Não verificado; precisa de teste isolado |
| **[DECISÃO]** | Exige confirmação do responsável |

---

## 1. Resumo executivo

| Status | Quantidade | Decisões |
| :--- | ---: | :--- |
| APROVADA | 2 | D3, D10 |
| APROVADA COM AJUSTES | 7 | D1, D2, D4, D5, D6, D8, D9 |
| REJEITADA | 1 | D7 |
| PENDENTE | 2 | D11, D12 (dividida: aprovada no plano interno, rejeitada no plano do chat até existir o sandbox) |

**Conclusões principais:**

1. **O HMAC (D2) não fecha o problema quando agente e aprovador são o mesmo usuário do sistema operacional.**
   - A chave simétrica precisa estar acessível a quem **verifica**.
   - No plano do chat, quem verifica é o `ai` chamado pelo próprio agente, pelo shell dele.
   - Isso é uma contradição de desenho no plano anterior.
   - A solução é **assinatura assimétrica**: a chave privada fica com o humano e a pública com o verificador. Para escopos críticos, a chave privada exige toque físico (FIDO2), que é a única proteção que resiste a um agente rodando com o mesmo uid.
2. **O sandbox (D1) é viável nesta máquina [FATO], mas o `--ro-bind / /` proposto vaza o `$HOME`.**
   - Isso inclui `~/.aws/sso` e `~/.ssh`, que ficam **legíveis**.
   - O desenho correto parte de um raiz mínimo com o `$HOME` em tmpfs (sistema de arquivos em memória) e montagens explícitas.
   - O `kiro-cli` precisa da própria sessão (`~/.local/share/kiro-cli`, `~/.aws/sso`) e de rede. Por isso, o sandbox do plano do chat **não protege a credencial do Kiro** contra o agente que roda dentro dele. Ele protege o resto do hospedeiro.
3. **Há uma escalada de privilégio que a auditoria subestimou.**
   - `docker` está na whitelist do `execSafe` (`src/engine/CommandRunner.ts:47`), e o usuário está no grupo `docker` [FATO: `groups`].
   - `docker run -v /:/host …` equivale a root.
   - O AUD-009 deve subir de MÉDIO para ALTO.
   - Isso também rejeita "Docker como sandbox lançado para os agentes" com o socket do usuário.
4. **A política MCP do IN (D5) já está quebrada de duas formas** [FATO]:
   - `mcpTools.e2e` declara `playwright.navigate` e `playwright.screenshot`, nomes que não existem no Playwright MCP 0.0.88 (o certo é `browser_navigate` e `browser_take_screenshot`). Assim, o filtro esconde todas as ferramentas do e2e.
   - No `~/.kiro/settings/mcp.json` do usuário (plano do chat), o Playwright roda como `@playwright/mcp@latest`, sem versão fixa, com `browser_evaluate` em `autoApprove`.
5. **"Nenhum papel com shell livre" (D12) é praticamente verdade no plano interno, mas o contrário no plano do chat.** No chat, 25 dos 27 agentes Kiro do IN têm `shell` [FATO], inclusive todos os revisores, e o fluxo do IN depende disso (testes, git, `graphify`, `ai`). Aplicar a decisão aos dois planos agora quebraria o IN.
6. **O "AI Ops Chat" (D7) é rejeitado como interface nova e obrigatória.**
   - Ele seria mais uma superfície de LLM e de injeção de prompt sobre a autorização.
   - O que existe hoje (CLI, gates por TTY, dashboard somente leitura, hooks) cobre a função de governança.
   - O nome no plano anterior se referia a um **lançador do provedor dentro do sandbox**, não a um chat. Essa divergência está registrada.
7. **A Fase 1 pode começar só pela parte sem dependência:**
   - D3 (remover a concessão de escopo);
   - correção das dependências sem troca de versão maior (D6, etapa 1);
   - política MCP de negação por padrão no plano interno (D5).

   O `ApprovalService` (D2) depende do sandbox (D1) e da decisão sobre o modelo de chave.
8. **A evolução incremental continua viável.** Nenhuma decisão exige reconstruir o projeto.

---

## 2. Diagnóstico da arquitetura real (o que importa para as decisões)

| Aspecto | Fato verificado | Fonte |
| :--- | :--- | :--- |
| Dois planos de execução | O plano interno (`Orchestrator`, `execSafe`, MCP do harness) executa ferramentas; no plano do chat (Kiro/Cline) o provedor executa e o harness só intercepta por hook | `src/engine/Orchestrator.ts`, `src/context/HookSync.ts`, `src/context/ProviderHookTable.ts` |
| Provedores instalados | `kiro-cli` e `kiro-cli-chat` em `~/.local/bin`; `cline` no nvm; **Claude Code ausente** (`claude` fora do PATH, sem `~/.claude`) | `command -v`, `ls -d` |
| Kernel e namespaces | Linux Mint 22.2, kernel 6.17.0-14; `unprivileged_userns_clone=1`; `apparmor_restrict_unprivileged_userns=0`; `max_user_namespaces=126534` | `/proc/sys` |
| bwrap | `/usr/bin/bwrap` 0.9.0 (sem setuid, modo userns); o `--unshare-all` deixou só o `lo` visível no `ip`, mas **`/sys/class/net` mostrou as interfaces do host** (docker0, wlp0s20f3…), porque o `--ro-bind / /` traz o `/sys` | execução mínima |
| Docker e podman | `docker` presente; usuário no grupo `docker`; `podman` ausente; `slirp4netns` presente; `pasta` ausente | `command -v`, `groups` |
| Aprovação | Frontmatter de `spec/<id>/requisito.md` (`estado`, `aprovado_sha`, `aprovado_por`, `aprovado_origem`); no IN, **7 specs `aprovado`, todas com origem `git-config`** | `src/spec/HumanApproval.ts`, `IN/spec/*/requisito.md` |
| Publicação no card | Único consumidor de `specApproved` → `remote-write`: `audit-commands.ts:2427-2431` (`--publicar-card`); **0 `published.json` no IN** | `find` |
| Profundidade real no chat | `harness-orchestrator` → 24 agentes; 13 agentes `harness-*` com `subagent`, cujos alvos (`code-reviewer`, `test-engineer`…) **não** têm `subagent`. Logo, a profundidade máxima já é 2 por configuração | `IN/.kiro/agents/*.json` |
| Profundidade no plano interno | 1: `runFanOut` não deixa o especialista criar agente | `Orchestrator.ts` |
| Executor de testes | Scripts Node simples (`scripts/check-*.mjs`), sem `node:test`, sem framework | `package.json`, busca por `node:test` |
| Custo medido | 1.037 turnos do Kiro; **863 turnos (cerca de 92% dos créditos) sem etapa atribuída**; 39 turnos sem metering; não há tokens (o Kiro não publica) | `ai ops cost --kiro --json` |

---

## 3. Matriz das 12 decisões

| # | Decisão | Status | Compatibilidade | Ajuste principal |
|---|---|---|---|---|
| D1 | Bubblewrap como sandbox | APROVADA COM AJUSTES | Alta (plano interno), média (plano do chat) | Raiz mínimo com o `$HOME` em tmpfs, não `--ro-bind / /`; rede por consumidor, não "desligada para todos"; Docker rejeitado como padrão |
| D2 | HMAC + código fora de banda | APROVADA COM AJUSTES | Média | Trocar HMAC por assinatura assimétrica (Ed25519 via `ssh-keygen -Y`); FIDO2 (`-sk`) para escopo crítico; o código fora de banda só vale com o sandbox |
| D3 | Remover concessão por spec aprovada | APROVADA | Alta | Remoção localizada em `AuthorizationFile.ts:111`; nenhum fluxo do IN depende disso |
| D4 | Provider injetável + Fake | APROVADA COM AJUSTES | Alta | Injeção por código (fábrica de sessão), **não** por `HARNESS_PROVIDER=scripted` |
| D5 | MCP deny-by-default no IN | APROVADA COM AJUSTES | Média | Lista por etapa com os nomes reais; aplicar no `executeOne`; corrigir `mcpTools.e2e`; fixar versão; o plano do chat depende do `mcp.json` do Kiro |
| D6 | Migrar zod e openai na Fase 1 | APROVADA COM AJUSTES | Média | Dividir: `cross-spawn`/`hono` sem versão maior (Fase 1); `openai` major e depois `zod` 4 (Fase 1c ou 2) |
| D7 | AI Ops Chat obrigatório | **REJEITADA** | Baixa | Lançador de sandbox (`ai ops chat-sandbox`) + fila de aprovações somente leitura no dashboard; aprovação fica na CLI assinada |
| D8 | Profundidade máxima 2 | APROVADA COM AJUSTES | Alta | Configurável (padrão 2) + limites globais; fechar a escalada via `ai` chamado pelo shell |
| D9 | c8 + Node Test Runner | APROVADA COM AJUSTES | Alta | Começar com `NODE_V8_COVERAGE` sobre os scripts atuais (verificado); c8 só como relatório (dev); sem migrar para `node:test` agora |
| D10 | Reavaliar LangGraph após a Fase 3 | APROVADA | Alta | Critérios objetivos na seção 4 |
| D11 | Demandas reais para baseline | **PENDENTE** | Média | Os dados de custo existem, mas sem etapa (92% não atribuído) e sem tokens; coleta nova necessária |
| D12 | Nenhum shell livre | **PENDENTE (dividida)** | Alta (interno), baixa (chat) | Aprovada no plano interno; no plano do chat, só depois do sandbox; revisores sem `shell` já agora |

---

## 4. Análise detalhada de cada decisão

### D1: Isolamento de execução (bwrap ou Docker)

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** |
| Evidência | `/proc/sys/kernel/unprivileged_userns_clone=1`, `apparmor_restrict_unprivileged_userns=0`, `bwrap` 0.9.0 executou com `--unshare-all` [FATO]. Consumidores de subprocesso: `CommandRunner.ts:72-76`, `McpClient.ts:46-51`, `KiroProvider.ts:175-180`, `HookSync` (adaptador), `E2ERunner`, `FastCheck`. Estado do provedor: `~/.local/share/kiro-cli/data.sqlite3`, `~/.aws/sso` [FATO] |
| Compatibilidade | **Alta** no plano interno (`execSafe`, MCP stdio); **média** no plano do chat (o `kiro-cli` precisa de rede, da sessão e do workspace gravável) |
| Problemas | (1) `--ro-bind / /` expõe o `$HOME` inteiro só para leitura, incluindo credenciais; também expõe `/sys` com os nomes das interfaces [FATO]. (2) bwrap não aplica seccomp sozinho; sem `--new-session` o TIOCSTI (injeção no terminal) é possível; sem `--die-with-parent` sobram processos. (3) `--unshare-net` derruba o MCP HTTP (Figma), o MCP do Azure (`npx` busca o pacote e chama dev.azure.com) e o próprio Kiro. (4) A distribuição pode passar `apparmor_restrict_unprivileged_userns` a 1 numa atualização (é o padrão do Ubuntu 24.04), e aí o bwrap para **[HIPÓTESE sobre a atualização]**. (5) **Docker:** o grupo `docker` dá root; um agente que alcance o socket escapa de qualquer política |
| Alternativa | **bwrap** com perfil por consumidor (abaixo). **Docker rejeitado** como padrão enquanto for rootful com o socket do usuário. **Podman rootless** seria a alternativa portável, mas não está instalado [FATO]. **Firejail e nsjail:** ausentes; não acrescentam o suficiente para justificar dependência nova. **Landlock:** opção futura para restringir o FS dentro do processo Node, se o kernel suportar (6.17 suporta **[HIPÓTESE: verificação do ABI]**) |
| Testes | T-SBX-00: userns e bwrap básico (feito nesta execução). T-SBX-01: perfil `exec` (lint/test do alvo passam, `~/.ssh` e `~/.aws` invisíveis, `curl` falha). T-SBX-02: perfil `mcp-net` (MCP Azure sobe; o ambiente mostra só as variáveis declaradas). T-SBX-03: `kiro-cli` no sandbox autentica com SSO **[HIPÓTESE]**. T-SBX-04: processos filhos morrem com o pai. T-SBX-05: `/sys` e `/proc` do host não vazam além do necessário |
| Risco residual | Dentro do sandbox do `kiro-cli` o agente lê o token SSO do Kiro (necessário ao provedor) e tem rede. O sandbox não impede o vazamento dessa credencial nem o uso dela, só restringe o resto do hospedeiro |
| Decisão humana | (a) Perfis de rede: "sem rede" para `exec`, "rede do host" para MCP e Kiro na 1b, e proxy de saída (`slirp4netns`) depois; (b) remover `docker` da whitelist do `execSafe` |

**Desenho de integração recomendado.** É um módulo `src/security/ExecutionSandbox.ts`, chamado pelos três pontos de subprocesso.

| Perfil | Montagens | Rede | Ambiente | Usado por |
| :--- | :--- | :--- | :--- | :--- |
| `exec` | `--ro-bind /usr /usr`, `/bin`, `/lib*`, `/etc/{ssl,resolv.conf,alternatives}` só leitura; `--tmpfs $HOME`; `--bind <worktree> <worktree>`; `--ro-bind <node prefix>`; `--tmpfs /tmp`; `--proc /proc`; `--dev /dev` | `--unshare-net` | Lista branca (D12) | `execSafe` (lint, test, build), `QALoop` |
| `mcp-local` | Igual a `exec` + cache do pacote MCP (`~/.npm/_npx/<hash>` só leitura) | `--unshare-net` | Só o que o servidor declarar | MCP sem rede (ex.: filesystem) |
| `mcp-net` | Igual a `mcp-local` | Rede do host (1b); proxy depois | Só o que o servidor declarar | MCP Azure, Playwright (navega) |
| `agent-cli` | `exec` + `~/.local/share/kiro-cli` (gravável) + `~/.aws/sso` (só leitura) + `~/.kiro` (só leitura) + `<workspace>` gravável | Rede do host | Mínimo para o SSO **[HIPÓTESE]** | `kiro-cli` (plano interno e lançador do chat) |

Opções comuns a todos os perfis:
- `--unshare-all` e, quando houver rede, `--share-net`;
- `--die-with-parent`, `--new-session` e `--cap-drop ALL`;
- `--hostname sandbox`;
- `prlimit` para CPU, memória e número de processos.

Os diretórios temporários são `--tmpfs /tmp` por execução. Os artefatos que precisam sobreviver vão para `<worktree>/.harness/tmp`.

O **DNS** segue o `resolv.conf` do host quando a rede é compartilhada. Sem rede, nenhuma resolução funciona, e esse é o efeito desejado.

**Serviços locais:**
- Com `--share-net`, o agente alcança o `127.0.0.1` do host: o dashboard em :3000, o office em :4317 e o Postgres local do IN.
- Isso é um risco real no IN, onde o MCP `postgres_sin` existe no plano do chat [FATO: nome visto nos eventos].
- Só um namespace de rede próprio com proxy (`slirp4netns`, sem `--disable-host-loopback`) fecha isso. Por isso a decisão (a) da tabela acima.

### D2: Aprovação humana (HMAC + código fora de banda ou commit assinado)

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** (o HMAC é substituído) |
| Evidência | Aprovação no frontmatter (`HumanApproval.ts:116-160`, `applyApproval` grava `aprovado_sha`); decisão em `CodeGateCheck.ts:40-52`; plano em `plano_aprovado_por`/`plano_sha`. Frase de autorização em `.harness/state/autorizacao` (`AuthorizationFile.ts`). Forja demonstrada na auditoria (seção 7.1) |
| Compatibilidade | **Média**: o fluxo de aprovação existe (`ai spec approve`, `ai plan approve`, TTY, identidade do git), mas a fonte da decisão é um arquivo editável pelo agente |
| Problemas | (1) **HMAC com o mesmo uid:** quem verifica precisa da chave. No plano do chat, o agente chama `ai build code` pelo shell, e esse `ai` precisa ler a chave para verificar. Se ele lê, o agente também lê. Se o sandbox esconde a chave, o `ai` dentro dele não verifica. É uma contradição. (2) O **código fora de banda** só é fora de banda se o canal não estiver ao alcance do agente: o `script(1)` captura o que aparece no pty; uma notificação via D-Bus é legível pelo mesmo usuário fora do sandbox. (3) **Autenticidade ≠ autorização:** a assinatura prova que um humano assinou *um registro*; quem decide se o registro cobre *esta ação* é o motor de autorização |
| Alternativa | **Assinatura assimétrica Ed25519**, via `ssh-keygen -Y sign/verify` (OpenSSH, sem dependência nova, o mesmo mecanismo da assinatura SSH do git) ou `node:crypto` (`generateKeyPairSync('ed25519')`). Detalhes abaixo |
| Testes | APV-01 aprovação válida libera; APV-02 frontmatter forjado não libera; APV-03 registro de outra spec não libera; APV-04 registro com `sha` antigo não libera; APV-05 registro expirado não libera; APV-06 nonce reutilizado não libera; APV-07 registro revogado não libera; APV-08 assinatura com chave fora de `allowed_signers` não libera; APV-09 com chave `-sk`, sem toque não assina (manual, documentado) |
| Risco residual | Com chave sem senha nem toque e com o agente fora do sandbox, a chave privada é legível pelo agente e a assinatura pode ser forjada. Só o FIDO2 resiste ao mesmo uid sem sandbox |
| Decisão humana | Tipo de chave: (a) `ed25519` com senha, (b) `ed25519-sk` (exige chave física), (c) os dois por escopo. Escopos que exigem `-sk` |

**Comparação**

| Mecanismo | Resiste a agente no mesmo uid sem sandbox? | Com sandbox? | Dependência | Custo humano |
| :--- | :--- | :--- | :--- | :--- |
| HMAC (chave em `~/.harness`) | Não | Não fecha (o verificador precisa da chave) | Nenhuma | Baixo |
| Serviço de autorização separado (outro uid ou daemon) | Sim, se o agente não alcança o socket com privilégio | Sim | Daemon e usuário dedicado (sudo) | Médio na instalação |
| Commit assinado (GPG/SSH) | Só se a chave tiver senha ou toque | Sim | Git e chave da pessoa | Médio |
| **Ed25519 assimétrico (registro externo)** | Só com senha ou toque | **Sim: a pública fica legível e a privada fora** | **Nenhuma** (`ssh-keygen`/`node:crypto`) | Baixo |
| Código fora de banda | Não (pty capturável) | Sim, se o canal ficar fora do sandbox | Nenhuma | Médio |
| **FIDO2 (`ed25519-sk`)** | **Sim (toque físico)** | Sim | Chave física | Médio |

**Fluxo recomendado:**

1. A pessoa roda `ai spec approve <id>` **fora do sandbox**.
2. O harness monta o payload canônico:
   ```
   {v:1, target:<hash da raiz do alvo>, kind:"spec"|"plan"|"scope",
    id, criteriaSha, planSha?, scopes[], nonce, issuedAt, expiresAt, by:<identidade>}
   ```
3. A assinatura é feita com `ssh-keygen -Y sign -n harness-approval -f ~/.harness/keys/approver`.
4. O registro é gravado em `~/.harness/approvals/<target>/<kind>-<id>-<nonce>.json` e a assinatura em `.sig`.
5. A verificação (`CodeGateCheck`, `AuthorizationEngine`) usa `ssh-keygen -Y verify` com `~/.harness/allowed_signers`, montado só para leitura no sandbox. Ela confere:
   - o alvo;
   - o `criteriaSha` igual ao atual (alteração posterior invalida);
   - a validade;
   - o nonce não consumido (para escopos de uso único);
   - a ausência na lista de revogação (`revoked.json`, também assinado).
6. A identidade é o `principal` do `allowed_signers` mais o `git config`, usado só como informação.
7. O frontmatter continua sendo escrito para leitura humana, mas **deixa de decidir**.
8. **Migração do IN:** as 7 specs aprovadas pelo `git-config` [FATO] precisam de reaprovação em lote (`ai spec reapprove --all`, com TTY).

### D3: Remover concessão de escopo por spec aprovada

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA** |
| Evidência | Concessão em `src/audit/AuthorizationFile.ts:111-113`; único chamador `src/cli/audit-commands.ts:2427-2431` (`--autonomous --publicar-card`) [FATO, grep]. No IN: 0 `published.json`, ou seja, a publicação automática nunca concluiu [FATO]; o `autorizacao.log` registra 1 concessão de `remote-write` por frase. Esse caminho continua |
| Compatibilidade | **Alta** |
| Problemas | `autoAllowedBySpec` tem **outro** uso legítimo: liberar `--auto` (autonomia funcional depois da aprovação). Esse uso é aprovação **funcional** e não deve ser confundido com autorização operacional. Verificado: `autoAllowed` (`Autonomy.ts`) exige `specId` concreto, e outra spec aprovada não libera [FATO] |
| Alternativa | Remover a linha 111-113. Escopo operacional só por: (a) frase do usuário (arquivo de autorização), (b) registro assinado com `scopes[]` (D2), ou (c) `approval.grantsScopes` declarado pelo alvo e assinado junto da spec. A opção (c) é **[DECISÃO]** |
| Testes | `check-autonomy`, caso "spec aprovada → remote-write autorizado (spec-aprovada)": hoje **afirma o comportamento a remover** [FATO]. Deve ser invertido. Novo: `--publicar-card` sem frase e sem registro → pendência registrada, sem chamada ao MCP (o servidor falso confirma) |
| Risco residual | Nenhum novo; o fluxo do IN passa a pedir a frase "autorizo a escrita", como já pede no chat |
| Decisão humana | Se a opção (c) existe ou se só a frase e o registro assinado concedem escopo |

### D4: Injeção de provider para testes

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** |
| Evidência | Interface comum `LLMProvider` (`src/providers/LLMProvider.ts:91-97`). Seleção em `ProviderFactory.createProvider` com `ProviderKind` em enum (`config/env.ts:13,20`). 4 pontos de criação: `command-registry.ts:106`, `audit-commands.ts:2059`, `memory-commands.ts:153,386`. Provedores falsos já existem só nos scripts (`check-agent-event.mjs:78`, `bench-fanout.mjs`). **`KIRO_CLI_BIN`** já permite trocar o binário do Kiro por variável (`KiroProvider.ts:60`) [FATO] |
| Compatibilidade | **Alta** para `Orchestrator` (já recebe `provider` em `RunOptions`); **média** para `runStage`, que monta a sessão dentro (`buildSession`) |
| Problemas | (1) A proposta anterior, `HARNESS_PROVIDER=scripted` por variável de ambiente, é **perigosa**: um agente pode definir a variável e fabricar o resultado de etapas de julgamento, como `review` e `audit --agentes`, que alimentam o portão (`review-gate`). (2) O `KIRO_CLI_BIN` já é uma porta para o mesmo abuso: um binário falso gera "aprovação" de revisão. (3) `spawnSync` no `KiroProvider` impede simular timeout e cancelamento sem bloquear o processo |
| Alternativa | Injeção **por código**: `buildSession(env, flags, stage, deps?)` e `runStage(args & {deps})`, com `deps.providerFactory`. Os testes importam `dist/` e passam o falso; a CLI nunca expõe essa escolha. A camada certa é o **runtime** (`AgentRuntime` recebe a fábrica), não o `Orchestrator`, para cobrir o Supervisor, os especialistas e os subagentes com o mesmo roteiro. `KIRO_CLI_BIN` e `KIRO_GATEWAY_URL` passam a ser registrados no `AuditLog` e marcam a execução como "não confiável" para os gates de julgamento |
| Testes | Fake com roteiro: texto, `tool_calls`, erro por classe (`RetryPolicy`), atraso (relógio falso), "modelo não encontrado" (troca de modelo), pedido de `agent.spawn` (Supervisor). Teste negativo: o binário de produção não aceita `scripted` em nenhuma flag ou variável (busca estática + execução) |
| Risco residual | O `KIRO_CLI_BIN` continua existindo (necessário à instalação) |
| Decisão humana | Manter `KIRO_CLI_BIN` ou restringi-lo a um caminho dentro de `~/.local/bin`/`PATH` do sistema |

### D5: MCP deny-by-default no IN

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** |
| Evidência | Registro em `McpRegistry.load` (local + global opcional `--mcp-from-kiro`); descoberta em `McpManager.start` (sobe **todos** os servidores e lista todas as ferramentas); aprovação em `isToolApproved` (`McpRegistry.ts:126-157`): sem `autoApprove`, tudo que não seja destrutivo pelo nome é aprovado; nome desconhecido cai no 1º servidor (`:169-171`). O filtro `mcpTools` (`Orchestrator.ts:96-105`) só reduz o catálogo **mostrado**; `executeOne` não o confere [FATO] |
| Compatibilidade | **Média** |
| Problemas | Ver abaixo |
| Alternativa | Política e lista (abaixo), aplicadas no `executeOne` hoje e no `ToolPermissionEngine` depois |
| Testes | MCP-01 ferramenta fora da lista da etapa não executa nem com o nome certo (servidor falso confirma que não recebeu); MCP-02 nome desconhecido → erro, sem queda no 1º servidor; MCP-03 `browser_run_code_unsafe` e `browser_evaluate` negados em todas as etapas; MCP-04 `list_changed` com ferramenta nova → negada até constar na lista; MCP-05 versão do pacote diferente da fixada → servidor não sobe |
| Risco residual | O plano do chat continua governado pelo `~/.kiro/settings/mcp.json` do usuário, fora do contrato do alvo |
| Decisão humana | Aprovar a lista abaixo; permitir ou não `browser_navigate` para fora do ambiente de teste; fixar a versão no `mcp.json` global do Kiro |

**Problemas encontrados [FATO]:**

1. **Nomes errados no IN:** `mcpTools.e2e: ["playwright.navigate","playwright.screenshot"]` (`IN/.harness/context.json:735`). No Playwright MCP 0.0.88 os nomes são `browser_navigate` e `browser_take_screenshot`. Como o filtro compara `playwright__navigate` com `playwright__browser_navigate`, **nenhuma** ferramenta do Playwright aparece no e2e interno.
2. **Sem `autoApprove` no `playwright` do IN** (`context.json:727`). Hoje, no plano interno, `browser_run_code_unsafe` ("RCE-equivalent", segundo o README do pacote) e `browser_evaluate` são **aprovados**. Eles não estão na lista de destrutivas.
3. **Versão sem fixar:**
   - IN: `npx -y @playwright/mcp`;
   - global do Kiro: `@playwright/mcp@latest`.
   - Há duas cópias no cache do npx (23/12 e 29/12), ambas 0.0.88 [FATO]. Uma versão nova entraria sem revisão.
4. **`mcp.json` global do Kiro (plano do chat):** o `autoApprove` contém `browser_evaluate` e `browser_run_code`. O segundo é um nome antigo: na 0.0.88 a ferramenta se chama `browser_run_code_unsafe`, então a entrada **não casa mais**. A renomeação a desaprovou por acaso. Esse arquivo é do usuário, não do alvo.

**Inventário extraído do pacote instalado.** Fonte: `@playwright/mcp` 0.0.88 (`~/.npm/_npx/9833c18b2d85bc59`). Nomes e tipo vêm de `playwright-core/lib/coreBundle.js`; o grupo e o `Read-only` vêm do README do pacote.

- **Padrão (sem `--caps`), 25 ferramentas.** É o que o IN usa.
  - *Core:* `browser_click`, `browser_close`, `browser_console_messages`, `browser_drag`, `browser_drop`, `browser_emulate_media`, `browser_evaluate`, `browser_file_upload`, `browser_fill_form`, `browser_find`, `browser_handle_dialog`, `browser_hover`, `browser_navigate`, `browser_navigate_back`, `browser_network_request`, `browser_network_requests`, `browser_press_key`, `browser_resize`, `browser_run_code_unsafe`, `browser_select_option`, `browser_snapshot`, `browser_take_screenshot`, `browser_type`, `browser_wait_for`.
  - *Tabs:* `browser_tabs`.
  - `Read-only: true` no README: `browser_console_messages`, `browser_find`, `browser_network_request`, `browser_network_requests`, `browser_snapshot`, `browser_take_screenshot`.
- **Opcionais (`--caps`), 58 ferramentas:** `config`, `network`, `storage` (cookies, localStorage, sessionStorage, `set_storage_state`), `devtools`, `vision` (mouse por coordenada), `pdf`, `testing` (`browser_verify_*`, `browser_generate_locator`). O total é 83. **Não habilitar** sem decisão; `storage` lê e grava cookies de sessão.

**Lista proposta para o IN**

| Classe | Ferramentas | Etapas |
| :--- | :--- | :--- |
| `read` | `browser_snapshot`, `browser_take_screenshot`, `browser_console_messages`, `browser_network_requests`, `browser_network_request`, `browser_find`, `browser_wait_for`, `browser_tabs` (listar) | `qa`, `e2e`, `audit`, `design-review`, `webperf` |
| `interact` (efeito só no navegador de teste) | `browser_navigate`, `browser_navigate_back`, `browser_click`, `browser_type`, `browser_fill_form`, `browser_select_option`, `browser_press_key`, `browser_hover`, `browser_drag`, `browser_drop`, `browser_handle_dialog`, `browser_resize`, `browser_emulate_media`, `browser_close` | `qa`, `e2e`, `audit` |
| **Negadas** | `browser_run_code_unsafe` (executa JS no processo do servidor), `browser_evaluate` (JS arbitrário na página), `browser_file_upload` (lê arquivo local e envia ao site: exfiltração) | todas |
| Fora (não habilitadas) | as 58 dos `--caps` | — |

Mais dois ajustes:
- O `browser_navigate` é **canal de saída**: a URL pode carregar dados. Restringir o host no `ToolPermissionEngine` (argumento `url` casando com a lista do alvo, por exemplo `localhost` e o host de homologação). O `--allowed-origins` do pacote **não é fronteira de segurança**, segundo o próprio README.
- Fixar `@playwright/mcp@0.0.88` no `context.json` do IN e no `mcp.json` do Kiro.

### D6: Migração do zod e do SDK OpenAI

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** (dividir em três etapas) |
| Evidência | Instalados [FATO, `npm ls`]: `zod` 3.25.76 (direto, usado pelo `openai` e pelo SDK MCP), `openai` 4.104.0, `@modelcontextprotocol/sdk` 1.32.2 (que pede `cross-spawn ^7.0.5` e `zod ^3.25 \|\| ^4.0`), `cross-spawn` 7.0.6, `hono` 4.13.17. Vulnerabilidades: `cross-spawn` <7.1.0/<7.1.1 (crítica e alta; Windows), `hono` <4.13.26 (baixa), `zod` <4.6.6 (alta, exaustão de memória), `openai` (via zod). Registro: `cross-spawn` 7.1.2 existe, dentro de `^7.0.5`; o SDK 1.32.3 existe; `openai@latest` = 7.82.1 com `zod ^3.25 \|\| ^4.0` em peer [FATO, `npm view`] |
| Compatibilidade | **Alta** para `cross-spawn`/`hono` (sem versão maior); **média** para `openai` (só em `OpenAIProvider.ts`: `new OpenAI`, `chat.completions.create`, com fallback para `fetch` nativo); **média** para `zod` (12 arquivos, cerca de 151 construções) |
| Problemas | No zod 4: (1) `z.record` com 1 argumento não é mais aceito, e há 3 usos [FATO]: `CommandGuard.ts:58,60` e `LocalContextLoader.ts:34`. (2) `.strict()` segue funcionando mas é legado (`z.strictObject`). (3) `.default()` mudou de semântica (o valor padrão passa a ser do tipo de saída e é aplicado antes); afeta `GuardConfigSchema`, `FlowConfigSchema` e `AuditContract`. (4) Mensagens de erro (`message` → `error`); os checks que comparam texto de erro (`check-contract`, "erro cita o campo desconhecido") podem quebrar **[HIPÓTESE]**. O `openai` 4→7 atravessa três versões maiores **[HIPÓTESE sobre o tamanho do impacto; superfície de uso pequena]** |
| Alternativa | **Etapa 1 (Fase 1a):** atualizar o lock de `cross-spawn` (≥7.1.2) e `hono` (≥4.13.26) dentro das faixas atuais, e o SDK para 1.32.3; nenhuma versão maior; elimina a crítica. **Etapa 2:** `openai` para a última versão maior (ou remover o SDK, já que o `OpenAIProvider` já tem caminho `fetch` nativo, o que elimina a dependência) **[DECISÃO]**. **Etapa 3:** `zod` 4, arquivo a arquivo, usando o subcaminho `zod/v4` que a 3.25 já publica **[HIPÓTESE: confirmar no pacote instalado]**, depois trocar o pacote |
| Testes | Antes: T-GAP-04 (OpenAIProvider com HTTP local), `check-contract`, `check-guard`, `check-prompt-authorization`, `check-audit-*` verdes. Depois: os mesmos; `npm audit --omit=dev` sem crítico e sem alto; teste de contrato com os `context.json` reais do IN (somente leitura) |
| Risco residual | A vulnerabilidade do zod (exaustão de memória) exige entrada grande e controlada. Hoje a entrada é o contrato local e as respostas do modelo; a exploração local é baixa, então ela não justifica antecipar o zod 4 para a Fase 1a |
| Decisão humana | Remover o SDK `openai` ou só atualizar; prazo do zod 4 |

### D7: Criar um "AI Ops Chat" e exigir o uso no IN

| Campo | Conteúdo |
|---|---|
| Status | **REJEITADA** (como chat novo e obrigatório) |
| Evidência | Governança existente: `ai spec approve`/`plan approve` (TTY), `ai ops lessons/memory approve\|reject`, `ai verify audit --gate`, `ai ops cost`, `ai ops doctor`, `command-guard.log`, `authorization.log`. Acompanhamento: dashboard (`dashboard-server.ts`, somente GET: `/events`, `/api/events`, `/api/projects`, `/api/now`, `/api/timeline`, `/api/traces`; ligado em `127.0.0.1`), office 3D, `ai ops office state`. Hooks que injetam contexto no chat (`HarnessHook`) |
| Compatibilidade | **Baixa**: duplicaria a CLI e criaria um terceiro plano de execução |
| Problemas | (1) Um chat com LLM processando pedidos de operação é **mais uma superfície de injeção de prompt**: texto de card ou de repositório chegaria ao modelo que opera. (2) Se a aprovação acontecer no chat, o agente pode digitar a aprovação, o mesmo defeito do AUD-001. (3) Uso obrigatório cria dependência operacional: com o chat fora do ar, o IN para. (4) **Divergência documental:** no `../03-plano/ARCHITECTURE_EVOLUTION_PLAN.md`, "`ai ops chat`" era o **lançador do provedor dentro do sandbox** (seções 5 e 18), não uma interface de chat |
| Alternativa | Várias interfaces sobre o **mesmo runtime**, sem orquestrador novo: (a) **CLI** continua a fonte das ações e a única via de aprovação (assinada, D2); (b) **`ai ops chat-sandbox`**: lançador do `kiro-cli` no perfil `agent-cli` (D1), recomendado no IN para trabalho com escrita, não obrigatório no início; (c) **dashboard**: fila de pendências **somente leitura** (aprovações pendentes, bloqueios do guard, orçamento), sem botão de aprovar. Um endpoint `POST` em 127.0.0.1 sem autenticação é alcançável por qualquer processo local, inclusive o agente; (d) **API** só depois, se houver cliente remoto, com autenticação |
| Testes | DSH-01 o dashboard não aceita métodos que alteram estado (`POST`/`PUT`/`DELETE` → 405); DSH-02 a fila mostra a pendência criada pela CLI; LCH-01 o lançador aplica o perfil e falha fechado se o bwrap não subir |
| Risco residual | O usuário pode abrir o Kiro direto, sem o lançador. O `umbrella check` deve avisar, e a política pode passar a exigir depois da medição |
| Decisão humana | Se o lançador vira obrigatório para escrita no IN e quando |

### D8: Profundidade máxima de subagentes igual a 2

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** |
| Evidência | Não há `AgentManager` [FATO]. Plano interno: o `runFanOut`/`runSpecialists` não deixa o especialista criar agente (profundidade 1); o `parentId` é emitido (`Orchestrator.ts:315-330`); teto de concorrência `HARNESS_FANOUT_MAX` (padrão 3). Plano do chat: `harness-orchestrator` → `harness-<etapa>` → especialista, e os especialistas não têm `subagent` (profundidade 2 **já aplicada por configuração gerada**, `KiroAgentSync.ts:174-184`) [FATO]. Rastreio: `SubagentPending`, `handoff` |
| Compatibilidade | **Alta** |
| Problemas | (1) **Escalada indireta:** um agente de nível 2 com `shell` (todos os especialistas do IN têm) pode rodar `ai build review`, que dispara um `runFanOut` interno com mais 2 especialistas. A profundidade "zera" ao atravessar do plano do chat para o interno. (2) Passar a profundidade por variável (`HARNESS_DEPTH`) não basta, porque o agente pode removê-la. (3) Custo: um único `qa` no chat é orquestrador + etapa + 3 especialistas = 5 agentes; com 92% dos créditos sem etapa atribuída (D11), não há medida desse custo hoje |
| Alternativa | Limites **configuráveis** no contrato (`agents.limits`): `maxDepth` (padrão 2), `maxAgentsPerTrace`, `maxParallel` (o atual `HARNESS_FANOUT_MAX`), `budget.credits`/`tokens`/`wallMs` por demanda, `maxAttempts` por tarefa. A profundidade é **atribuída pelo `AgentManager`**, nunca declarada pelo agente. Para a escalada indireta: o `ai` executado **dentro** do sandbox de um agente (nível ≥1) recebe um descritor de concessão montado pelo `AgentManager` (arquivo só leitura no sandbox, com profundidade e orçamento restantes) e recusa criar agentes quando a profundidade passa do limite. Sem o descritor, o `ai` dentro do sandbox fica em modo "sem fan-out" (falha fechada). O cancelamento da árvore propaga o `AbortSignal` pai→filho e mata os processos pelo grupo (`--die-with-parent` + `setsid`) |
| Testes | DEL-01 nível 2 pedindo agente → negado e registrado; DEL-02 `ai build review` dentro do sandbox de nível 2 → sem especialistas; DEL-03 `maxAgentsPerTrace` atingido → `blocked: limit`; DEL-04 cancelar a raiz encerra os descendentes (sem pid restante); DEL-05 falha de neto vira falha do filho, que decide retry ou bloqueio |
| Risco residual | Fora do sandbox (Kiro aberto direto), a escalada indireta continua possível |
| Decisão humana | Valores padrão dos limites; existe caso real que precise de 3 níveis? Nenhum foi encontrado nas configurações do IN [FATO] |

**Profundidade 2 é suficiente?** Não encontrei caso que a exceda. Um subagente de banco chamado pelo especialista de backend é o nível 2. A delegação plana (o Supervisor cria todos, sem hierarquia) é mais simples de controlar e de custear. Recomendo que o Supervisor **prefira a delegação plana** e use o nível 2 só quando o especialista tiver a capacidade `delegate`.

### D9: Cobertura de testes (c8 ou Node Test Runner)

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA COM AJUSTES** |
| Evidência | Os testes são scripts Node simples, sem `node:test` [FATO]. Node 24.17.0 tem `--experimental-test-coverage`, `--test-coverage-lines`, `--test-coverage-branches` e `--test-coverage-include`, **mas só para `node --test`** [FATO, `node --help`]. `tsconfig.json` com `sourceMap: true` e `.js.map` em `dist/` [FATO]. **`NODE_V8_COVERAGE` funciona com os scripts atuais, inclusive nos subprocessos da CLI**: `check-guard` gerou 16 arquivos, com dados de blocos de `dist/hooks/CommandGuard.js` [FATO] |
| Compatibilidade | **Alta** |
| Problemas | (1) Migrar os 88 scripts para `node:test` só para ter cobertura é custo sem ganho funcional. (2) O `node --test` mediria só o processo do teste, não os subprocessos que os checks disparam (`spawnSync(node, [CLI, …])`), a menos que use `NODE_V8_COVERAGE` também **[HIPÓTESE]**. (3) Meta global de porcentagem incentiva testar o fácil |
| Alternativa | **Fase 0:** `npm run check` com `NODE_V8_COVERAGE` em pasta temporária + relatório por `c8 report` (o c8 só lê esse formato e mapeia para TS pelo source map). O `c8` como **devDependency** não vai para produção **[DECISÃO: instalação]**. Sem instalar, um script próprio de cerca de 80 linhas soma as faixas por arquivo de `dist/` (sem mapear para TS). Limites: **catraca por módulo** (a cobertura de um módulo tocado não pode cair) + lista de **módulos obrigatórios** (os da seção 16.1 do plano anterior) com cobertura de ramos > 0 em cada função pública, em vez de porcentagem global |
| Testes | COV-01 a cobertura é gerada sem alterar o resultado do `check`; COV-02 a mutação que remove um teste reduz a cobertura do módulo e reprova a catraca |
| Risco residual | Cobertura de linha e ramo não prova comportamento; a mutação negativa continua sendo o critério principal |
| Decisão humana | Instalar o c8 (devDependency) ou ficar no script próprio |

### D10: Reavaliar o LangGraph depois da Fase 3

| Campo | Conteúdo |
|---|---|
| Status | **APROVADA** |
| Evidência | Abstrações existentes suficientes para o grafo próprio: estado atômico (`ExecutionMemory.writeAtomic`), pool com teto (`runFanOut`), máquina de decisão por artefato (`AuditAutonomy.nextAction`), plano com dependências (`TaskPlan`), contratos `zod`. O LangGraph não está instalado [FATO] |
| Compatibilidade | **Alta** |
| Problemas | Sem critério, a decisão vira opinião |
| Alternativa | Critérios abaixo |
| Testes | O mesmo conjunto SUP-* e P-* rodando nas duas implementações, se houver protótipo |
| Risco residual | O custo de trocar cresce com o tempo |
| Decisão humana | Aceitar os critérios |

**Critérios objetivos para a reavaliação.** Medir no fim da Fase 3; adotar se **≥3** valerem:

1. O código próprio de grafo, checkpoint e retomada passa de cerca de 1.500 linhas (sem testes).
2. Surge a necessidade de subgrafos aninhados, de voltar no tempo (time-travel) ou de editar o estado durante a execução, e isso custa mais de uma fase para implementar.
3. Mais de 3 defeitos de concorrência ou retomada em produção em 60 dias.
4. O LangGraph JS mantém compatibilidade com o `zod` em uso e não exige `@langchain/core` nos provedores. Verificar na época.
5. Um protótipo com o mesmo cenário S3 mostra a mesma latência (diferença dentro da variação medida) e menos código.

Não adotar se:
- o framework exigir trocar o `LLMProvider` pelo modelo de chat dele;
- ou se a persistência dele não aceitar o armazenamento atômico local.

### D11: Demandas reais do IN para a linha de base de custo

| Campo | Conteúdo |
|---|---|
| Status | **PENDENTE** |
| Evidência | `ai ops cost --kiro --json` [FATO]: 1.037 turnos; por etapa, `nao-atribuido` = 863 turnos e cerca de 7.933 créditos (cerca de 92%); `code` 58, `debug` 50, `plan` 45, `review` 18, `qa` 3 turnos; 39 turnos sem metering. Por demanda: 28 identificadores + `sem-id` (268 turnos). **Falsos identificadores:** `387116` é o número do usuário no caminho do workspace (`/home/sn-387116`), e `393249` não foi identificado. A heurística `demandaDe` erra. `.harness/tasks/` do IN: 5 tarefas, só `72194` com 4 registros de custo. O Kiro não publica tokens (comentário em `KiroUsage` e no zip `consumo-kiro`) |
| Compatibilidade | **Média**: há crédito real por sessão e por demanda, mas não por etapa nem por agente |
| Problemas | (1) Sem atribuição por etapa não dá para comparar etapa a etapa. (2) As sessões misturam trabalho humano (conversa) e trabalho do agente; o tempo de relógio inclui a espera humana. (3) Não há tokens. (4) Os IDs de demanda trazem conteúdo do produto; o título da sessão contém texto do card |
| Alternativa | Protocolo abaixo |
| Testes | BEN-01 a coleta não grava conteúdo (só métricas e IDs anonimizados); BEN-02 a atribuição por etapa passa de 92% sem atribuição para <10% nas execuções novas (meta de instrumentação, não de desempenho) |
| Risco residual | A amostra pequena (3 a 6 demandas) dá variância alta; os resultados são indicativos |
| Decisão humana | Escolher as demandas; aceitar a anonimização |

**Protocolo de linha de base:**

1. **Instrumentar antes de medir.** Corrigir a atribuição: a janela da etapa (`windows.json`) já existe para o plano interno; o plano do chat precisa gravar a etapa a partir do hook de delegação (o evento já tem `stageOrigin`). Também filtrar identificadores que não são demanda (lista de exclusão do alvo).
2. **Seleção.** O responsável escolhe 2 demandas por classe, usando critérios objetivos:
   - *simples*: 1 repositório, ≤3 arquivos no diff, sem migração;
   - *média*: 2 repositórios ou 4 a 10 arquivos;
   - *complexa*: ≥3 repositórios ou migração ou >10 arquivos.

   O diff já está no git dos repositórios e o `ChangePacket` mede. **Não indico demandas reais aqui** como representativas: os números por demanda acima servem só para mostrar que há dados.
3. **Comparação justa.** Reexecutar cada demanda escolhida a partir do mesmo commit base, em worktree, com a mesma spec aprovada e os mesmos verificadores. Duas vezes no fluxo atual (`ai build …` sequencial) e duas vezes no novo. Registrar à parte a intervenção humana (número de mensagens e de aprovações).
4. **Métricas:** créditos (Kiro) ou tokens (APIs); número de chamadas ao modelo; tempo total e por etapa sem espera humana; número de agentes; retrabalho (rodadas de QA, tarefas reexecutadas); resultado do portão (aprovado ou não); diff final igual ou equivalente (verificadores passam).
5. **Confidencialidade:** guardar só IDs anonimizados (hash com sal local) e métricas; o relatório fica no IN (`qa-harness/`), fora do git da empresa, conforme o steering do usuário.

### D12: Nenhum papel com shell livre por padrão

| Campo | Conteúdo |
|---|---|
| Status | **PENDENTE** (dividida por plano) |
| Evidência | **Plano interno:** não há ferramenta de shell nativa; as ferramentas vêm do MCP + `repo_map`. Execução por `execSafe` (whitelist com `npm`, `npx`, `node`, `python`, `make`, `docker`, `git`… `CommandRunner.ts:23-48`) em `QALoop`, `fix-commands`, `verify-commands`, `E2ERunner`. MCP do IN sem lista: `browser_run_code_unsafe` aprovado (D5). O `kiro_default` no `KiroProvider` roda com `--no-interactive` e sem `--trust-all-tools`; se ele recusa ou executa as próprias ferramentas nesse modo é **[HIPÓTESE]**. **Plano do chat:** 25 dos 27 agentes do IN têm `shell`, inclusive todos os revisores; só `harness-constraints` e `harness-debrief` não têm [FATO]. O `TOOLS_BY_STAGE` (`KiroAgentSync.ts:72-86`) dá `shell` a `qa`, `review`, `ship`, `audit`, `debug`, `webperf` |
| Compatibilidade | **Alta** no plano interno; **baixa** no plano do chat |
| Problemas | (1) No chat, o fluxo do IN depende do shell (vitest no host, `graphify`, `ai`, `git` local, scripts de auditoria). Tirar o shell sem substituto quebra o trabalho. (2) "Execução por ferramenta controlada" no plano interno pode ser contornada por outro processo: `npm test` executa código do repositório, `node` na whitelist executa qualquer coisa, e **`docker` na whitelist + usuário no grupo `docker` = root** [FATO]. (3) A chamada `ai` pelo shell do chat reabre o plano interno com permissões próprias (D8) |
| Alternativa | **Plano interno, aprovar já:** nenhum papel com shell; o `execSafe` passa a aceitar **só comandos declarados** no contrato (`commands.*`, `repos.*.test`), com `argv` em modelo fixo; remover `node`, `python`, `docker` e `git` genéricos; o git vira ferramenta tipada (`git.status`, `git.diff`, `git.commit` com escopo); tudo no perfil `exec` do sandbox; cada execução vai para o `AuditLog` (comando declarado, hash dos argumentos, código de saída, duração). **Plano do chat, em etapas:** (1) agora, tirar o `shell` dos agentes só de leitura que não rodam teste (`adr-reviewer`, `architecture-reviewer`, `estimation-analyst`, `risk-analyst`, `context-gatherer` **[DECISÃO: este usa shell para grep?]**); (2) depois do sandbox, o shell dos demais só dentro do perfil `agent-cli`; (3) o shell "livre" vira shell no sandbox, com o guard como aviso. O Supervisor pede operação privilegiada por `human.request` (D2), nunca por shell |
| Testes | SH-01 `execSafe` recusa comando não declarado (`node -e`, `docker run`); SH-02 comando declarado roda no sandbox; SH-03 o revisor sem shell continua produzindo o relatório (check do agente gerado); SH-04 `ai` dentro do sandbox respeita a concessão (D8) |
| Risco residual | O comando declarado (`npm test`) executa o código do repositório: contido pelo sandbox, não impedido |
| Decisão humana | Lista de agentes do chat que perdem o `shell` já; aceitar a divisão por plano |

---

## 5. Evidências encontradas no código

| Evidência | Arquivo:linha / comando |
| :--- | :--- |
| Concessão por spec aprovada | `src/audit/AuthorizationFile.ts:111-113`; chamador `src/cli/audit-commands.ts:2427-2431` |
| `autoAllowed` exige id concreto | `src/spec/Autonomy.ts` (`if (specId && … specApproved(cwd, specId))`) |
| Teste que afirma a concessão | `scripts/check-autonomy.mjs` (caso "spec aprovada -> remote-write autorizado (spec-aprovada)") |
| Aprovação no frontmatter | `src/spec/HumanApproval.ts:116-160`; `src/spec/CodeGateCheck.ts:40-52` |
| `docker` e `node` na whitelist | `src/engine/CommandRunner.ts:23-48` |
| Ambiente herdado | `src/mcp/McpClient.ts:49`, `src/providers/KiroProvider.ts:179`, `src/engine/CommandRunner.ts:75` |
| Filtro MCP só no catálogo | `src/engine/Orchestrator.ts:96-105` (filtra `tools`); `executeOne` (`:248-299`) não confere |
| Política permissiva e queda no 1º servidor | `src/mcp/McpRegistry.ts:150-153`, `:169-171` |
| Nomes errados do Playwright no IN | `IN/.harness/context.json:735` (`playwright.navigate`, `playwright.screenshot`) |
| Playwright sem versão fixa | `IN/.harness/context.json:727`; `~/.kiro/settings/mcp.json` (`@playwright/mcp@latest`) |
| Inventário do Playwright | `~/.npm/_npx/9833c18b2d85bc59/node_modules/@playwright/mcp` 0.0.88 (README: grupos e `Read-only`); `playwright-core/lib/coreBundle.js` (83 nomes) |
| Agentes do IN com shell e subagent | `IN/.kiro/agents/*.json` (25/27 com `shell`; 14 com `subagent`) |
| `TOOLS_BY_STAGE` | `src/context/KiroAgentSync.ts:72-86` |
| Interface de provedor | `src/providers/LLMProvider.ts:91-97`; `ProviderFactory.ts`; `config/env.ts:13,20` |
| `KIRO_CLI_BIN` | `src/providers/KiroProvider.ts:60` |
| Usos de `z.record` com 1 argumento | `src/hooks/CommandGuard.ts:58,60`; `src/context/LocalContextLoader.ts:34` |
| Cobertura nativa | `node --help` (24.17.0); `NODE_V8_COVERAGE` + `check-guard` → 16 arquivos com dados de `CommandGuard.js` |
| Custo real | `ai ops cost --kiro --json` (números na D11) |
| Ambiente de sandbox | `/proc/sys/kernel/*`, `bwrap --version`, execução mínima, `groups` |

---

## 6. Compatibilidade com os módulos atuais

| Módulo | D1 | D2 | D3 | D4 | D5 | D6 | D8 | D9 | D12 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `CommandRunner` (`execSafe`) | Recebe o sandbox | — | — | — | — | — | — | Medido | Comandos declarados |
| `McpClient`/`McpManager` | Perfil `mcp-*` | — | — | — | Lista por etapa | SDK MCP | — | Medido | — |
| `McpRegistry` | — | — | — | — | Negação por padrão; sem fallback | — | — | Medido | — |
| `Orchestrator` | — | — | — | Recebe a fábrica | Aplica a lista no `executeOne` | — | `parentId`/profundidade | Medido | — |
| `KiroProvider` | Perfil `agent-cli` | — | — | `KIRO_CLI_BIN` auditado | — | — | — | Medido (binário falso) | `kiro_default` [HIPÓTESE] |
| `OpenAIProvider` | — | — | — | Testável com HTTP local | — | SDK openai | — | Medido | — |
| `HumanApproval`/`CodeGateCheck` | Chave fora do sandbox | Registro assinado | — | — | — | — | — | — | — |
| `AuthorizationFile` | — | Lê `scopes[]` assinados | Remove a linha 111 | — | — | — | — | — | — |
| `LocalContextLoader`/`AuditContract` | Contrato `sandbox` | Contrato `approval` | — | — | Contrato `tools` | zod 4 | `agents.limits` | — | `commands` |
| `KiroAgentSync` | Lançador | — | — | — | — | — | Já limita a 2 | — | Remove `shell` dos revisores |
| `CommandGuard`/`HarnessHook` | Vira aviso | — | — | — | — | `z.record` | — | — | Aviso |
| `dashboard-server` | — | Fila somente leitura | — | — | — | — | — | — | — |

---

## 7. Interdependências

| Par | Relação | Efeito na ordem |
| :--- | :--- | :--- |
| **1 + 12** | Sem sandbox, "sem shell" no chat quebra o IN; com sandbox, o shell no chat fica aceitável. No plano interno, a D12 vale sem o sandbox (comandos declarados), mas `npm test` ainda executa código do repositório | D12-interno na Fase 1a; D12-chat depois da 1b |
| **2 + 3** | A D3 retira a concessão implícita; a D2 cria a concessão explícita (`scopes[]` assinados). Fazer a D3 antes da D2 obriga a frase manual no `--publicar-card` (aceitável: nunca foi usado) | A D3 pode vir antes |
| **2 + 1** | A chave privada fora do alcance do agente exige o sandbox (ou FIDO2) | D2 depois da D1, ou com `-sk` |
| **4 + 8** | O teste do Agent Manager (profundidade, limites, cancelamento) precisa do provedor roteirizado que peça `agent.spawn` | D4 na Fase 0 |
| **5 + 12** | O `browser_run_code_unsafe` é "shell" por outro nome; a D12 sem a D5 deixa essa via aberta | Juntas na Fase 1a |
| **7 + 2** | Aprovar no chat anularia a D2; a fila do dashboard é só leitura | A D7 rejeitada simplifica a D2 |
| **8 + 11** | Os limites de custo por árvore precisam de medida por agente e por etapa; hoje 92% não é atribuído | Instrumentação da D11 antes da Fase 4 |
| **9 + 4** | Cobertura dos provedores só com fakes determinísticos | Fase 0 |
| **10 + 8** | O desenho do `AgentManager` (árvore, cancelamento, checkpoint) é o que o LangGraph ofereceria; os critérios da D10 se medem nele | Reavaliação depois da Fase 3 |
| **1 + 5** | O MCP Playwright precisa de rede (navegar) e de navegador (Chromium em `~/.cache/ms-playwright`); o MCP Azure precisa de rede e do PAT; o perfil `mcp-net` é obrigatório. Com `--share-net`, o MCP alcança o loopback do host (Postgres local, dashboard) | O proxy de saída vira requisito para fechar o loopback; até lá, o risco é aceito e registrado |

**Mudança de ordem recomendada:** a instrumentação de custo da D11 e o provedor injetável da D4 entram na Fase 0. A D3, a D5, a D6-etapa1 e a D12-interno entram na Fase 1a, sem depender do sandbox. A D1 entra na 1b, e só então a D2.

---

## 8. Contradições e riscos

### 8.1 Contradições com os documentos anteriores

| # | Documento anterior | O que se verificou agora |
| :--- | :--- | :--- |
| C1 | Plano, 11.3: "A + sandbox protege a chave HMAC" | O verificador dentro do sandbox também precisa da chave; com HMAC não fecha. Trocar por chave assimétrica |
| C2 | Plano, 16.0 e decisão 8: injeção por `HARNESS_PROVIDER=scripted` | Variável herdável permite fabricar o resultado de etapas de julgamento. Injeção só por código |
| C3 | Plano, 5 e 18: `ai ops chat` (lançador) | Lido como "chat operacional" na D7. São coisas diferentes; renomear para `ai ops chat-sandbox` |
| C4 | Plano, 11.2: "rede negada por padrão" | Incompatível com o Kiro e com MCPs de rede; a rede é por perfil |
| C5 | Plano, 11.2: Docker como alternativa | Grupo `docker` = root; o Docker rootful não serve de sandbox para o agente |
| C6 | Auditoria: AUD-009 MÉDIO | Com o usuário no grupo `docker`, `docker` na whitelist é escalada a root; deve ser ALTO |
| C7 | Auditoria, 7.3: "o Playwright sem `autoApprove` libera tudo" | Correto, mas o filtro do e2e no IN está com nomes errados; o efeito prático hoje é o e2e interno **sem** Playwright e as outras etapas com tudo |
| C8 | Auditoria, 1: "bwrap ausente" (implícito na ausência de sandbox) | Já corrigido no plano: o bwrap está presente e funcional |
| C9 | Plano, 2.1: "o `--ro-bind` do raiz" (implícito no desenho) | O `--ro-bind / /` expõe o `$HOME`; desenho corrigido na D1 |

### 8.2 Riscos sem mitigação no conjunto atual

1. **A credencial do Kiro dentro do sandbox do chat.** O agente lê o SSO e tem rede. Mitigação parcial: limitar o tempo de vida do token (fora do harness).
2. **O loopback do host com rede compartilhada** (Postgres local do IN, dashboard) até existir o proxy.
3. **O `mcp.json` global do Kiro**, fora do contrato do alvo: o harness pode avisar (`umbrella check`), mas não aplicar.
4. **Uma atualização da distribuição ativando `apparmor_restrict_unprivileged_userns`** e desligando o bwrap. Mitigação: o lançador falha fechado e o `ai ops doctor` avisa.
5. **Engenharia social na aprovação:** o agente pede para a pessoa aprovar algo errado. A assinatura não protege contra isso; o conteúdo assinado precisa ser exibido de forma legível.

---

## 9. Alternativas técnicas (síntese)

| Tema | Proposta original | Recomendação |
| :--- | :--- | :--- |
| Sandbox | bwrap, rede desligada | bwrap com perfis (`exec`, `mcp-local`, `mcp-net`, `agent-cli`), `$HOME` em tmpfs, `slirp4netns` + proxy depois; Podman rootless como portátil (se instalado); Docker rootful rejeitado |
| Aprovação | HMAC + código fora de banda | Ed25519 (`ssh-keygen -Y`), `-sk` para escopos críticos, registro externo, nonce, validade e revogação |
| Escopo por spec | Remover | Remover; concessão só explícita |
| Provedor de teste | Interface injetável + Fake | Injeção por código na camada de runtime; sem variável de ambiente |
| MCP | Negação por padrão + inventário do Playwright | Lista por etapa com os nomes reais; aplicada no `executeOne`; versão fixa; `run_code_unsafe`, `evaluate` e `file_upload` negados |
| Dependências | Migrar zod e openai na Fase 1 | Três etapas; só a primeira (sem versão maior) na Fase 1a |
| AI Ops Chat | Chat obrigatório | Lançador de sandbox + fila somente leitura; aprovação só na CLI assinada |
| Profundidade | Fixa 2 | Configurável, padrão 2, atribuída pelo `AgentManager`, com descritor de concessão no sandbox |
| Cobertura | c8 + `node:test` | `NODE_V8_COVERAGE` sobre os scripts + `c8 report`; catraca por módulo |
| LangGraph | Reavaliar depois da Fase 3 | Reavaliar com os 5 critérios |
| Linha de base | Demandas reais | Instrumentar a atribuição antes; seleção por critério de diff; reexecução no mesmo commit |
| Shell | Nenhum por padrão | Interno: sim, já; chat: em etapas, após o sandbox |

---

## 10. Recomendações finais

1. Aprovar D3 e D10 como estão.
2. Aprovar D1, D2, D4, D5, D6, D8 e D9 **com os ajustes** desta validação, em especial:
   - D2: chave assimétrica;
   - D4: injeção sem variável de ambiente;
   - D5: corrigir os nomes do e2e e fixar a versão.
3. Rejeitar a D7 como chat e substituí-la por lançador de sandbox e fila somente leitura.
4. Dividir a D12 por plano de execução.
5. Tratar a D11 como trabalho de instrumentação antes de virar uma linha de base.
6. Reclassificar o AUD-009 para ALTO e remover `docker` da whitelist do `execSafe` na Fase 1a.

---

## 11. Decisões pendentes do responsável

| # | Pergunta | Bloqueia |
| :--- | :--- | :--- |
| H1 | Tipo de chave de aprovação: `ed25519` com senha, `ed25519-sk` (chave física) ou os dois por escopo | Fase 1b (D2) |
| H2 | Perfis de rede: aceitar rede do host para MCP e Kiro na 1b (risco do loopback) até o proxy | Fase 1b (D1) |
| H3 | Concessão de escopo junto da spec (`approval.grantsScopes`) ou só frase e registro assinado | Fase 1a (D3) |
| H4 | Lista do Playwright (D5) e hosts permitidos para `browser_navigate` | Fase 1a (D5) |
| H5 | Remover o SDK `openai` (usar só `fetch`) ou atualizar para a versão maior | Fase 1c (D6) |
| H6 | Lançador do chat no sandbox: recomendado ou obrigatório para escrita no IN, e quando | Fase 1b (D7) |
| H7 | Valores padrão de `agents.limits` | Fase 4 (D8) |
| H8 | Instalar o `c8` como devDependency | Fase 0 (D9) |
| H9 | Demandas e anonimização da linha de base | Fase 0 (D11) |
| H10 | Agentes do chat do IN que perdem o `shell` já | Fase 1a (D12) |
| H11 | Remover `docker` (e `node`/`python` genéricos) da whitelist do `execSafe` | Fase 1a |
| H12 | Restringir o `KIRO_CLI_BIN` | Fase 1a (D4) |
| H13 | Fixar a versão do Playwright no `~/.kiro/settings/mcp.json` (arquivo do usuário) | Fase 1a |
| H14 | Reaprovação em lote das 7 specs do IN quando a D2 entrar | Fase 1b |

---

## 12. Impacto no roadmap

| Fase | Antes (plano) | Depois desta validação |
| :--- | :--- | :--- |
| 0 | Linha de base e testes | **+ D4** (injeção por código, fakes), **+ D9** (cobertura por `NODE_V8_COVERAGE`), **+ instrumentação da D11** (atribuição por etapa, filtro de IDs falsos) |
| 1a | Core P0 | **D3, D5** (lista, nomes, versão, aplicação no `executeOne`), **D6-etapa 1** (`cross-spawn`, `hono`, SDK 1.32.3), **D12-interno** (comandos declarados, sem `docker`/`node`), `CredentialBroker`, `failMode`, redator, `AuditLog`, revisores do chat sem `shell` |
| 1b | Sandbox + aprovação | **D1** (perfis) → **D2** (Ed25519, depois da D1) → lançador do chat (D7 reformulada) |
| 1c | — | **D6-etapas 2 e 3** (`openai`, `zod` 4) |
| 2 | Tool Runtime | Sem mudança |
| 3 | Task Runtime | Sem mudança; medir os critérios da D10 no fim |
| 4 | Supervisor | **D8** com descritor de concessão; limites globais |
| 5–6 | Paralelismo e otimização | Linha de base da D11 comparada |

---

## 13. Condições para iniciar a Fase 1

**Fase 1a (pode começar após a Fase 0):**
- [ ] Respostas a H3, H4, H10, H11, H12 e H13.
- [ ] Fase 0 concluída: fakes (D4), checks de caracterização dos módulos tocados (`execSafe`, `McpRegistry`, `McpClient`, `AuthorizationFile`), cobertura gerada (D9).
- [ ] `check-autonomy` com o caso da concessão marcado como comportamento a inverter.

**Fase 1b:**
- [ ] H1, H2, H6 e H14 respondidas.
- [ ] T-SBX-01…05 executados em ambiente isolado; T-SBX-03 (SSO do Kiro no bwrap) é o de maior incerteza.
- [ ] `ai ops doctor` detectando a restrição de userns (falha fechada).

**Fase 1c:**
- [ ] H5 respondida.
- [ ] T-GAP-04 (OpenAIProvider com HTTP local) verde antes da troca.

**O conjunto é suficiente para iniciar a Fase 1a.** Ele não é suficiente para a 1b sem os testes de sandbox e as respostas H1/H2.

---

## 14. Checklist de implementação futura

- [ ] Inverter o caso "spec aprovada → remote-write" em `check-autonomy` e remover `AuthorizationFile.ts:111-113` (D3).
- [ ] `executeOne` conferir a lista da etapa (`mcpTools`) antes de chamar; nome desconhecido = erro; sem queda no 1º servidor (D5).
- [ ] Corrigir `IN/.harness/context.json:735` para `playwright.browser_navigate` e `playwright.browser_take_screenshot`; declarar `autoApprove` do Playwright conforme a lista; fixar `@playwright/mcp@0.0.88` (D5).
- [ ] Atualizar `cross-spawn` ≥7.1.2, `hono` ≥4.13.26 e o SDK MCP 1.32.3 sem versão maior; `npm audit --omit=dev` sem crítico (D6).
- [ ] `execSafe` só com comandos declarados; remover `docker`, `node` e `python` genéricos (D12, AUD-009).
- [ ] Remover `shell` dos agentes de revisão do chat definidos em H10 (D12).
- [ ] `buildSession`/`runStage` aceitarem `deps.providerFactory`; nenhuma flag ou variável `scripted` (D4).
- [ ] `KIRO_CLI_BIN` e `KIRO_GATEWAY_URL` registrados no `AuditLog` e marcando a execução como não confiável para os gates (D4).
- [ ] Script de cobertura (`NODE_V8_COVERAGE` + relatório) e catraca por módulo (D9).
- [ ] Atribuição de etapa no plano do chat e filtro de IDs falsos no `KiroUsage` (D11).
- [ ] `ExecutionSandbox` com os quatro perfis; `--die-with-parent`, `--new-session`, `--cap-drop ALL`, `$HOME` em tmpfs; testes T-SBX (D1).
- [ ] `ApprovalService` com Ed25519 (`ssh-keygen -Y`), `allowed_signers`, nonce, validade e revogação; `CodeGateCheck` deixa de ler o frontmatter como decisão (D2).
- [ ] `ai ops chat-sandbox` e fila somente leitura no dashboard, que recusa métodos que alteram estado (D7).
- [ ] `agents.limits` e descritor de concessão do `AgentManager` (D8).
- [ ] Medir os critérios da D10 no fim da Fase 3.
