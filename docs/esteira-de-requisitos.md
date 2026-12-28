# Esteira de requisitos: spec → aprovação → código

A aplicação publica o requisito; o harness conduz a **pausa** que autoriza o
código. Nada aqui decide *o que* construir — decide *quando* construir.

## 1. Os artefatos (do alvo, em `spec/`)

```
spec/<ID>-<slug>/
├── requisito.md        # frontmatter flat + História, Regras, CA-n (com `prova:`), Não-objetivos
├── plano-de-teste.md   # CT × requisito × caminho (feliz/triste) — NASCE com a spec
├── desenho.md          # arquivos, contratos, fronteira, riscos
└── tarefas.md          # T-n · escopo · fronteira · cobre · wave
```

`CA-n` + `prova:` é o elo com o teste: `unit:<arquivo>`, `jornada:<nome>@<passo>`
ou `api:<nome>` (fase E). O índice de requisitos e o rastreio são **derivados**
(`gen-requisitos` / `gen-rastreio` no alvo), com `--check` no gate do repo.

### Quando o plano é preenchido e executado

O plano **nasce vazio** com a spec (estrutura + lembrete) e só é **executado
depois da implementação** — é o roteiro da auditoria de código que já existe.

| Momento | O que acontece |
| :--- | :--- |
| `ai spec new` | grava `plano-de-teste.md` com as colunas e duas linhas de exemplo, sem CT inventado |
| implementação | a feature entra no código; é agora que se sabe qual perfil bloqueia, qual id dá 404, qual regra recusa |
| preenchimento | o plano é preenchido com casos concretos, um `feliz` por critério e os `triste` reais |
| `ai verify audit --plan` | **recusa** rodar sem implementação detectada; com ela, mede formato e caminho |
| `ai verify audit --pacote` | monta o pacote de QA (testes felizes e tristes, prints, evidências) |

Por que não preencher antes: os dois planos reais do workspace (`59076`,
`71354`) só são específicos porque listam perfil real, versão de área, curso e
capacidade — dados que existem apenas depois do código. Gerar CTs antes produz
template com cara de cobertura (ADR 0001 §8).

```bash
ai spec new <ID> "<título>" --tipo Improvement   # cria requisito.md + plano vazio
ai spec new <ID> "<título>" --tristes permissao,erro-api   # escolhe as categorias tristes
ai spec new <ID> "<título>" --sem-plano          # só o requisito
```

A coluna **`Caminho`** aceita `feliz`, `triste` e `regressao`. As categorias
tristes exigidas vêm de `audit.plan.requiredSadPaths` no alvo; cada uma pode ser
dispensada no laudo com `n/a caminho:<categoria>: <motivo>`.

### Fonte única do plano

`spec/<ID>-<slug>/plano-de-teste.md` é a fonte. O `--plan` lê daí primeiro e do
`.harness/audit/<ID>/plano-testes.md` só como compatibilidade. Para o fluxo
antigo, `--plan --materialize` grava a cópia derivada (com cabeçalho dizendo de
onde veio) — cópia que se sabe cópia não vira segunda verdade.

## 2. Os comandos

```bash
ai spec new <ID> "<título>"            # abre rascunho
ai spec new <ID> "<título>" --card 73736   # + briefing do card (tipo, filhas→repo, critérios) + lições + baseline (0 crédito)
ai spec draft <ID>                     # rascunho pelo modelo com fan-out PARALELO (context-gatherer ∥ risk-analyst ∥ test-engineer),
                                       # recebendo o contexto comum e gravando `## Abordagem` no requisito
ai spec review <ID>                    # laudo de lacunas (advisory)
ai spec approve <ID>                   # PAUSA e registra a aprovação
ai spec list                           # id, estado, pasta
ai plan draft <ID>                     # desenho pelo modelo (usa a `## Abordagem`; fan-out do plan c/ estimation-analyst)
```

**Contextualização e planejamento paralelos (OFF-003).** A spec já é o
planejamento; o que era em série (ler o card, entender a demanda, decidir a
abordagem) passou a ser orquestrado: `spec new --card` traz o card + lições +
baseline (0 crédito) e `spec draft` roda os especialistas da etapa `spec` **em
paralelo** com esse contexto comum, gravando `## Abordagem` + CA candidatos no
próprio `requisito.md` (sem arquivo extra). O prompt do orquestrador (Kiro e
Cline) tem a regra **"Pedido novo"**: briefing → `spec new --card` →
`spec draft` → `spec review` → **parar** e pedir aprovação → `spec approve` →
`plan draft`. A interação é do chat; o gate continua humano (`spec approve`).

## 3. O gate (uma decisão por feature)

`approve` mostra o veredito do DoR e para:

```
── RV-042 · Captura do pagamento e reserva de estoque
   5 critério(s) (teto 10) · estado rascunho · sha 3f9c8a1d
  ! CA-3: texto sem condição explícita (EARS recomendado) — aceito como texto-livre
  ok pode aprovar

[a] aprovar   [e] editar   [r] rejeitar   [s] sair
```

| Tecla | Efeito |
| :--- | :--- |
| `a` | grava `aprovado_por/conta/em/sha`, `avisos_aceitos`, `aprovado_terminal` |
| `e` | sai com código 3, nada gravado |
| `r` | pede motivo, grava `estado: rejeitado` |
| `s` | nada |

**Bloqueio não oferece `[a]`**: se houver qualquer ✗ no DoR, nada é aprovado.

## 4. DoR (o que a máquina confere)

1. todo `CA-n` tem `prova:`; 2. nível válido; 3. ids únicos; 4. **≤10 critérios**
(acima: divida a feature); 5. avisos: texto sem EARS, critério longo, seção ausente.

> **A existência da prova** (o arquivo/jornada de `prova:` já existe no disco?)
> **não** é conferida no DoR de `review`/`approve`: a spec nasce antes da
> implementação e o arquivo da prova nasce com ela. Essa verificação fica para
> depois da aprovação, em **`ai verify proofs`** (`evaluateProofExistence`).

## 5. Guardas (o agente não assina)

| Guarda | Por quê |
| :--- | :--- |
| `stdin` é TTY | agente/CI roda com pipe |
| sem `HARNESS_AGENT`, `CLINE_*`, `CI` | é assim que o ambiente se denuncia |
| `--por` grava `aprovado_terminal: false` | aprovação declarada é visível como tal |

Identidade: `git config user.name` / `user.email` + usuário/host do SO.

## 6. Hash: o critério aprovado é o critério usado

`aprovado_sha` = sha256 de `CA-n|texto|prova` (normalização **idêntica** à do
`gen-rastreio` do alvo). Editar qualquer critério depois da aprovação:

- `ai spec review` avisa: *critérios mudaram depois da aprovação (sha A → B)*;
- `make check` do alvo reprova (`gen-rastreio --check`).

Re-aprovar é uma decisão consciente, nunca um efeito colateral.

## 6.1 O segundo gate (G2) — só quando há risco

`ai plan create` escreve `desenho.md` e `tarefas.md` (uma tarefa por critério,
como ponto de partida). `ai plan verify` confere: CA órfão, tarefa sem escopo/
fronteira, `fronteira: teste` tocando produto (e vice-versa), dependência em wave
igual ou posterior.

`ai plan approve` **dispensa o G2** quando o plano tem ≤3 tarefas e não toca
`packages/contrato` nem migration — e nesse caso grava `plano_aprovado_por:
dispensado`. Com risco, abre a mesma pausa do G1 e grava `plano_sha` (editar o
plano depois invalida).

## 6.2 O código só começa com gate verde

`ai build code <taskId> "<instrução>" --spec <ID>` verifica, antes de chamar o
modelo:

- G1: a spec existe, está `aprovado` e o `aprovado_sha` casa com os critérios de
  hoje;
- G2: quando o plano tem risco, `plano_aprovado_por` existe e `plano_sha` casa.

Sem `--spec`, o comando **recusa**. `--sem-spec` existe para manutenção
declarada: avisa, e a decisão fica registrada no histórico da task.

O rework segue a outra pista: `ai fix <RW-id>` exige `ca:` (o critério violado)
— `--forcar` só para registro legado.

`ai verify api` roda `verification.api.command` (persona de API, L1) e registra
como `testRuns[].kind = "api"`. Sem essa chave no `.harness/context.json`, o
comando diz o que declarar em vez de inventar um comando.

## 6.3 Ver o rastreio de fora (`verify proofs`)

```bash
ai verify proofs [--json]
```

Lê as specs do alvo e responde, sem escrever nada:

- **cada CA** tem prova? qual? ela existe (arquivo, jornada e passo)?
- **catálogo de jornadas**: nome, comando declarado em `e2e.journey`, quantos
  `test.step` a spec tem e **qual CA ela prova**.

Sai com código 1 quando uma prova declarada não resolve ou uma jornada
declarada não tem spec — o artefato durável continua sendo o `rastreio.json` do
alvo (`gen-rastreio --check`); aqui é leitura sob demanda, sem risco de drift.

## 7. Limites

- O harness **não escreve** requisito nem código: ele lê, mede e registra.
- Bugfix não passa por aqui: o `RW-*.md` + `ai fix` já são a decisão humana.
- Juiz de LLM não aprova nada — só o humano no terminal.
