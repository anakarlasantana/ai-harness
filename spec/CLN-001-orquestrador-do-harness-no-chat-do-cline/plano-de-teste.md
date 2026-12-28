# Plano de Testes — CLN-001 (Orquestrador do harness no chat do Cline)

> Gerado por `ai spec new`. Este é o **plano** da auditoria: ele é **executado
> depois da implementação**, quando a feature já está no código — é aí que se
> sabe quais caminhos tristes são reais. Custo de geração: zero crédito de
> modelo.
>
> Regras de preenchimento:
> 1. Todo `CA-n` do `requisito.md` precisa de ao menos **um caso `feliz`**.
> 2. Todo plano executável precisa de ao menos **um caso `triste`**.
> 3. As categorias tristes exigidas pelo alvo (`audit.plan.requiredSadPaths`)
>    precisam aparecer em algum caso `triste` — ou ser dispensadas na seção 7
>    com `n/a caminho:<categoria>: <motivo>`.
> 4. A coluna `Caminho` aceita: `feliz`, `triste`, `regressao`.
> 5. `ai verify audit CLN-001 --plan` recusa rodar sem implementação detectada.

**Título:** Orquestrador do harness no chat do Cline (dois provedores)
**Tipo de demanda:** Improvement
**Sprint alvo:** — · **Branch:** `—`
**Fontes:** pedido de 24/12/2026 no chat; código do Cline CLI 3.0.77 (binário)

## 1. Testabilidade

Tudo por CLI (`ai ops cline sync-agents|check-agents|orchestrator-prompt`) num
workspace `mkdtemp`: nenhum modelo é chamado (0 crédito). A prova de que o chat
"não ignora" o system prompt é (a) o bloco estar no arquivo que o Cline injeta
(`.clinerules/harness-roteamento.md`) e (b) o check reprovar se ele faltar; o
runtime (se o modelo do chat obedece) só tem prova por artefato: um transcript
com `spawn_agent`/tool `harness-*` — sem isso o veredito é `nao_verificado`.

## 2. Requisitos consolidados

| ID | Requisito | Origem |
| :--- | :--- | :--- |
| CA-1 | sync gera `.cline/agents/harness-<etapa>.yaml` com `providerId`/`modelId` | pedido |
| CA-2 | bloco ORQUESTRADOR no `.clinerules` com tabela + "delegue antes de responder" | pedido |
| CA-3 | sem `providerByStage`: YAML sem `providerId` (herda; 1 provedor ok) | pedido |
| CA-4 | YAML com `providerId`/`modelId` → o Cline usa no subagente (vence o chat) | binário |
| CA-5 | `check-agents` reprova bloco/YAML ausente | pedido |
| CA-6 | `orchestrator-prompt` imprime o prompt para `cline -s` | pedido |

## 3. Mapa de impacto

Fonte: `impacto.md` (não gerado — a árvore do `src/` não tem consumidor prévio
do Cline além do `ProviderHookTable`).

| Área | Por que é afetada | CT(s) de regressão | Ou n/a: motivo |
| :--- | :--- | :--- | :--- |
| `src/context/ClineAgentSync.ts` | novo módulo | CT-001..CT-004 | n/a |
| `src/context/ProviderHookTable.ts` | `delegationTools` do cline | CT-009 | n/a |
| `src/cli/lessons-commands.ts` | comandos `ai ops cline …` | CT-001, CT-006 | n/a |
| `scripts/check-cline-agents.mjs` | novo check | CT-001..CT-010 | n/a |

## 4. Abordagem

| Nível | Execução |
| :--- | :--- |
| Unitário | `node scripts/check-cline-agents.mjs` |
| Integração/API | CLI `dist/index.js` em workspace `mkdtemp` |
| Sistema/Aceitação | CT-010: transcript com `spawn_agent` (ou `nao_verificado`) |

## 5. Casos de teste

| ID | Caso | Módulo | Prioridade | Tipo | Caminho | Resposta | Requisito | Perfil | Tema |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CT-001 | `sync-agents --emit` gera `harness-<etapa>.yaml` com `providerId`/`modelId` | `ClineAgentSync` | Crítica | CLI | feliz | | CA-1 | n/a | n/a |
| CT-002 | bloco ORQUESTRADOR no `.clinerules` com tabela e "delegue antes de responder" | `ClineAgentSync` | Crítica | CLI | feliz | | CA-2 | n/a | n/a |
| CT-003 | tabela do prompt derivada de `agents.byStage` (não escrita à mão) | `ClineAgentSync` | Crítica | CLI | feliz | | CA-2 | n/a | n/a |
| CT-004 | `ai ops cline orchestrator-prompt` devolve o prompt completo | CLI | Crítica | CLI | feliz | | CA-6 | n/a | n/a |
| CT-005 | sem `providerByStage`: YAML sem `providerId`, check passa | `ClineAgentSync` | Crítica | CLI | feliz | | CA-3 | n/a | n/a |
| CT-006 | mutação: tirar bloco ORQUESTRADOR → `check-agents` reprova | CLI | Crítica | CLI | triste | | CA-5 | n/a | n/a |
| CT-007 | mutação: `modelId` vazio no YAML → reprova | CLI | Crítica | CLI | triste | | CA-5 | n/a | n/a |
| CT-008 | mutação: `providerByStage` aponta provedor não declarado → reprova | CLI | Crítica | CLI | triste | | CA-5 | n/a | n/a |
| CT-009 | `delegationTools` do cline inclui `spawn_agent` (e hook grava delegado) | `ProviderHookTable` | Crítica | CLI | feliz | | CA-4 | n/a | n/a |
| CT-010 | transcript com `spawn_agent`/tool `harness-*`; sem evidência → `nao_verificado` | runtime | Crítica | CLI | feliz | | CA-4 | n/a | n/a |

- **Um CT feliz por critério:** CA-1 (CT-001), CA-2 (CT-002, CT-003), CA-3 (CT-005), CA-4 (CT-009, CT-010), CA-5 (CT-006..CT-008), CA-6 (CT-004).
- **Categorias tristes que o alvo cobra:** `permissao`, `dado-invalido`, `duplicidade`, `nao-encontrado`, `erro-api` — dispensadas na seção 7 (não é UI/HTTP).
- **Preencha com o código já implementado** na auditoria.

## 6. Cenários BDD (pt-BR)

```gherkin
Funcionalidade: Orquestrador do harness no chat do Cline

  Cenário: CT-001 sync gera os agentes de etapa com provedor e modelo
    Dado um workspace com `.harness/context.json` (agents.byStage + providerByStage)
    Quando rodo `ai ops cline sync-agents --emit`
    Então existe `.cline/agents/harness-code.yaml` com `providerId` e `modelId` da etapa

  Cenário: CT-002 o bloco do orquestrador é injetado na regra que o Cline lê
    Quando rodo `ai ops cline sync-agents --emit`
    Então `.clinerules/harness-roteamento.md` tem o bloco ORQUESTRADOR com a tabela
    E a instrução "antes de responder, delegue à tool harness-<etapa>"

  Cenário: CT-006 o chat não pode ignorar o orquestrador (mutação)
    Dado que o bloco ORQUESTRADOR foi removido do `.clinerules`
    Quando rodo `ai ops cline check-agents`
    Então o comando reprova (exit 1)

  Cenário: CT-010 prova de delegação (artefato)
    Dado uma sessão do Cline com o prompt do orquestrador
    Quando o pedido é enviado
    Então o transcript contém `spawn_agent`/tool `harness-*`
    E sem essa evidência o resultado é `nao_verificado` (não PASS)
```

## 7. Limitações desta execução

- `n/a caminho:permissao: não é UI/HTTP; a prova é por CLI (exit code).`
- `n/a caminho:dado-invalido: os campos vazios são mutação negativa (CT-007), não fluxo de usuário.`
- `n/a caminho:duplicidade: sync é idempotente por marcador; repetição não gera duplicata.`
- `n/a caminho:nao-encontrado: artefato ausente é CT-006/CT-007.`
- `n/a caminho:erro-api: nenhum provedor de modelo é chamado (0 crédito).`
- `n/a tela: sem UI; a prova é transcript/arquivo gerado.`
- `n/a resposta:variantes-de-resposta: não é fluxo de resposta de usuário (é config de agente).`
