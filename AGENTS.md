# AGENTS.md — ai-harness

Regras para qualquer agente (Cline, Kiro, Claude, Codex) que mexa neste
repositório. Ele é a **fábrica**: roda em outros repos e não conhece nenhum
deles. O que muda por app é o `.harness/context.json` do alvo.

## Definition of Done (executável)

`npm run check` tem de terminar com **EXIT 0** e imprimir **134** linhas
`tudo ok` antes de qualquer commit. A lista de checks é a de `package.json` →
`check:all` (auditoria · spec/plan · tool runtime · task runtime · supervisor ·
paralelismo · otimização · jornada `check-agentic-journey` · …).

`npm run validate:expansion` é a **carga de propósito da expansão** (fases 2–6 +
transversais: `security-bypass`, `coverage-ratchet`, `mutation`).

O hook `.githooks/pre-commit` roda o mesmo comando; nunca use `--no-verify`.

Os checks de auditoria rodam contra **fixtures reais** (plano de 25 CTs, laudo
de auditoria, 21 capturas) e cada um tem **mutação negativa**: apagar a
evidência tem de reprovar. Check que só sabe dizer "ok" não vale.

`npm run check:mutation` é a prova mais forte e roda **fora** do `check` (é
lento): copia um workspace real, deixa o portão verde e aplica 8 mutações —
todas as 8 têm de reprovar.


## A regra que organiza o repositório

| Onde | O que fica |
| :--- | :--- |
| `src/` | **algoritmo** — como medir, comparar, decidir |
| `.harness/context.json` do alvo | **política** — o que é pronto, quais comandos, quantas rodadas |
| `.kiro/hooks/` do alvo | **interceptação** — bloquear antes, exigir revisão ao terminar |

Se uma regra de negócio exigir código aqui, a declaração vazou. Se uma decisão
de engenharia exigir editar o `src/`, ela não é do serviço.


## Idioma e nomenclatura

- **Código em inglês**: nomes de arquivo, tipos, funções, variáveis, flags,
  colunas e chaves de contrato.
- **pt-BR** para: comentários, mensagens de CLI, documentação, `docs/` e nomes de
  domínio do **produto** no alvo (`loja`, `requisitos.json`) — nunca no harness.
- **Nome autoexplicativo**: o arquivo diz o que é ou faz. Se precisa do doc para
  entender, o nome está errado. Sigla só se for universal (`E2E`, `CLI`, `HTTP`).
- `PascalCase.ts` quando o arquivo exporta tipo/classe; `kebab-case` para script.
  `scripts/check-file-names.mjs` reprova o resto — inclusive palavra em português.
- Sem `Dor.ts`, `Prova.ts`, `Dossie.ts`, `Escopo.ts`: o modelo é
  `SpecReadiness.ts`, `ProofResolver.ts`, `ReworkBriefing.ts`, `PatchScope.ts`.

## Regras duras

1. A superfície do CLI é a de [`docs/glossario.md`](docs/glossario.md) — fonte
   única. Comando visível fora dela (ou o contrário) reprova o check.
2. O harness **executa** o que o alvo declara; não embute Medusa, Next, Playwright
   nem nome de container no código.
3. Gate humano é TTY: agente não aprova spec (`HARNESS_AGENT`, `CLINE_*`, `CI`
   são recusados de propósito).
4. Artefato de máquina (`.harness/tasks/`, `.harness/tests/`, `.harness/rework/`)
   não entra no git.
5. Diff mínimo: sem reformatação geral, sem renomear por gosto, um assunto por
   commit com a medição no corpo.

## Onde olhar antes de mexer

| Preciso de | Vá para |
| :--- | :--- |
| comandos e termos | `docs/glossario.md` |
| **o ciclo de auditoria** | `docs/auditoria.md` |
| **arquitetura, premissas e as 3 camadas** | `docs/arquitetura.md` |
| ciclo do teste ponta-a-ponta | `docs/verificacao-e-testes.md` |
| esteira de requisitos (G1/G2) | `docs/esteira-de-requisitos.md` |
| fluxo de correção (RW) | `docs/fluxo-de-rework.md` |
| memória de erros (lições) | `docs/memoria-de-erros.md` |
| monitoramento e escritório 3D (comandos, endpoints, arquitetura) | `docs/monitoramento-e-office.md` |
| mapa dos docs | `docs/README.md` |
| **evolução agentic** (portal · progresso · ressalvas) | `spec/EVOLUCAO-AGENTIC/README.md` · `spec/EVOLUCAO-AGENTIC/IMPLEMENTATION_PROGRESS.md` · `docs/implementation-evidence/FINAL/closure.md` |
| como o alvo declara tudo | `.harness/context.json.example` |
