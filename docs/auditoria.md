# Auditoria: do diff ao laudo, com portão

Uma auditoria só termina quando o **portão** passa. Sem portão, "laudo" é um
resumo com boa redação — foi exatamente o defeito que motivou este módulo: um
relatório real fechou como aprovado com 6 casos `INCONCLUSIVO` e as pendências
descritas em prosa.

## O ciclo (cada etapa é um comando)

```bash
ai verify audit <ID> --branch          # 1. branch × sprint (exit 3 = pare)
ai verify audit <ID> --impact          # 2. mapa de impacto (0 crédito de modelo)
#                                          3. o agente escreve plano-testes.md
ai verify audit <ID> --plan            # 4. valida o plano (CT × requisito × impacto)
ai verify audit <ID> --run             # 5. executa com orçamento (isolamento por CT)
ai verify audit <ID> --visual-matrix   # 6. matriz de evidência (tema/largura/inspeção)
ai verify audit <ID> --laudo           # 7. laudo no formato do alvo
ai verify audit <ID> --gate            # 8. portão (exit 1 = não terminou)
ai verify audit <ID> --state           # 9. grava o estado da demanda
ai verify audit <ID> --autonomous     # ciclo autônomo: veredito de 3 estados + próxima ação + bugs (0 crédito)
```

## Os seis aprendizados herdados (e por que cada um virou motor)

| # | Aprendizado | Motor | O que muda |
| :- | :--- | :--- | :--- |
| 1 | Estado por demanda que sobrevive entre sessões | `StateStore` | três arquivos, três donos; `.harness/state/<ID>.md` |
| 2 | Lições viram prevenção, não parágrafo | `LessonStore`/`LessonPromoter` | repetição (≥2) sugere check |
| 3 | Guard: 8 categorias de bloqueio | `GuardExpectations` | verifica; o hook do alvo interrompe |
| 4 | Fechamento exige revisão carimbada com hash | `AuditGate` | portão como artefato, não prosa |
| 5 | Auditoria com ambiente, temas e orçamento | `RunBudget` + `EvidenceMatrix` | 3 rodadas, claro+escuro, 1366 |
| 6 | Autorização por frase, com prazo e escopo | `GuardExpectations` | só a frase do **usuário** libera |

## O que cada etapa garante (e o que ela não faz)

| Etapa | Garante | Não faz |
| :--- | :--- | :--- |
| `--branch` | que a branch auditada é a que será entregue | atualizar a branch |
| `--impact` | que cada área afetada é conhecida | provar que a área foi testada |
| `--plan` | que todo CT cita requisito e o impacto está coberto | julgar se o caso é bom |
| `--run` | que ninguém reexecuta até "passar" | escolher o critério de sucesso |
| `--visual-matrix` | matriz de captura e inspeção declarada | **ver** a imagem |
| `--laudo` | que nenhum PASS sai sem artefato | publicar no card |
| `--gate` | que as seis famílias de pendência foram checadas | liberar merge |

### Veredito de 3 estados (`--autonomous`)

`--autonomous` também **executa** os CTs sem resultado, usando o que o alvo
declara em `audit` (o harness não conhece framework):

- `audit.ctTests[CT]` — comando exato (string) ou `{ repo, test }`;
- `audit.testCommands[repo].command` — com `{ct}` substituído;
- `audit.repos[repo].test` — comando base + `--grep CT-xx`;
- sem declaração ⇒ o CT fica `inconclusivo` ("sem teste automatizado") — nunca `pass` inventado.

Cada execução grava `resultado-ct.json` (`status` + `evidence`), e `fail` vira bug
em `bugs.json` (`BugLedger`).

O elo `bug → fila → reteste`: quando um CT falha, o `--autonomous` cria o bug em
`bugs.json` com a **fila da task filha do card** (`[Backend]`/`[Frontend]`);
`--retest BUG-001` (ou `--retest all`) marca o bug como `aguardando-reteste` e o
próximo `--autonomous` **re-executa o CT** — só fecha com `pass` + evidência
(`retest`), se falhar reabre. E gera os 3 campos de QA do card
(`card/*.html`, `payload-update.json`, `comentario-card.md`) a partir dos artefatos.

Quando a próxima ação é `laudo`, o `--autonomous` **gera o laudo** (0 crédito) a
partir dos artefatos — veredito de 3 estados, matriz de testes, registro de bugs
e métricas — e reavalia; a ação `publish` continua exigindo autorização
(`--publicar-card --authorized remote-write` ou — o caminho correto — o arquivo do
usuário em `.harness/state/autorizacao`, gravado pelo hook a partir da frase da pessoa;
o agente não se autoriza, e a flag só vale em TTY humano sem marca de agente/CI)
(`--publicar-card --authorized remote-write`).

`--autonomous` lê os artefatos (plano, `resultado-ct.json`, `bugs.json`, `laudo.md`,
`impacto.md`) e devolve **APROVADA | REPROVADA | PENDENTE** com **quatro taxas
separadas** (execução, aprovação, cobertura de cenários, cobertura de requisitos).
Nunca "100% verde com falha":

- **APROVADA** — todos os CT obrigatórios executados e aprovados, sem bloqueio;
- **REPROVADA** — falha confirmada, achado P0/P1 ou inconclusivo pela política do alvo;
- **PENDENTE** — CT obrigatório sem execução, bloqueio externo, ou requisito sem cenário.

Um `pass` com **ressalva** (ex.: "comprovado com instrumentação") é rebaixado para
`inconclusivo` — ressalva não substitui execução (HU 70154). Os bugs ficam em
`.harness/audit/<ID>/bugs.json` e só fecham com **evidência de reteste**.


## Fan-out multi-agente (julgamento multi-perspectiva)

A auditoria também (`STAGE_CONFIG.audit.specialists`): `ai verify audit <ID> --agentes` roda
`code-reviewer`, `security-auditor`, `architecture-reviewer` e `test-engineer` em paralelo, cada
um no seu modelo (`agents.byStage.audit.specialists[]`), e grava `<persona>.md` em
`qa-harness/laudos/<ID>-agentes-<data>/`. A janela de execução fica em
`.harness/audit/windows.json`, para o `ai ops cost --kiro` atribuir os turnos à etapa `audit`.

O julgamento de **qa** ganhou fan-out (`STAGE_CONFIG.qa.specialists`): além do
`test-engineer` primário, correm em paralelo `code-reviewer`, `security-auditor`
e `architecture-reviewer` — cada um no seu modelo (`agents.byStage.qa.specialists[]`).
O `spec` também: `context-gatherer` (lê o código), `risk-analyst`, `test-engineer`.

Regras: o primário roda **junto** com os especialistas (um `Promise.all`, teto
`HARNESS_FANOUT_MAX`); o **merge** é do orquestrador; o crédito é o mesmo do modo
sequencial (o ganho é **latência**). A visão antes de gastar: `ai build <etapa>
--dry-run` (linha `FAN-OUT (paralelo): primary=... + [...]`) e `ai ops alloc`
(coluna `fan-out`).

> Rework 72439: uma classe de resposta que ninguém olhou passou no portão de
> uma única perspectiva. A multi-perspectiva é a resposta ao "ninguém olhou".

## Cobertura de respostas do fluxo (partição de equivalência)

`PathCoverage` mede **existência** de 1 caso feliz + 1 triste + 6 categorias tristes
fixas. Ele **não mede as opções que o fluxo pode devolver**. O rework 72439 (HU 70154)
é a prova: o plano de 16 CTs cobriu os CA do card, passou no portão, e o rework achou
5 classes de entrada que nenhum CT tocou (numeração com texto de apoio, `5 * 4 = 20`,
inicial em lista, ano no início da linha, regex cúbica, `##Título` sem espaço, crase,
`~~`, `\\`, lista em bloco de código, `3. III.`).

O eixo é declarado em `audit.plan.responseFamilies` (cada família: `detect` = o **fluxo** —
lista de arquivos/globs do conversor, serviço, use-case, controller e componente que
participam do fluxo; o diff de QUALQUER um ativa a exigência — e `variants` = as classes)
e medido por `scripts/check-response-coverage.mjs` (ex.: a 71356 só mexe nos consumidores
do fluxo, não no conversor, e ainda assim precisa cobrir as opções de resposta):

- a coluna `Resposta` do plano cita a variante de cada CT;
- dispensa `n/a resposta:<variante>: <motivo>`;
- sem diff casando o `detect`, a família não é exigida;
- `--self-test` prova, por mutação negativa, que plano só-base reprova.

**Quem descobre as classes é o julgamento** (agente/QA, via `harness-qa` +
`audit-rules` regra 17); o portão determinístico só mede que a lista declarada está
coberta. A lista cresce por `ai ops lessons capture` — cada rework vira uma classe + check.


## A decisão

```
P0/P1 aberto                       → changes_required
qualquer caso FAIL                 → changes_required
caso INCONCLUSIVO/BLOQUEADO        → approved_with_restrictions
tudo PASS e sem bloqueante         → approved
```

`unverifiedBlocksApproval: false` no contrato permite ao alvo aceitar
`approved` com não-verificado — é política do serviço, declarada, não default.

## O `n/a` é dívida declarada, não tapume

`n/a <item>: <motivo>` na seção **Limitações** dispensa um item no portão —
**com motivo**. Sem os 10 caracteres de motivo, o portão continua reprovando.
É a diferença entre registrar o que não foi feito e esconder.

## Limites declarados

1. **O harness não interpreta a imagem — ele a MEDE.** Com `visual.pixels`
   ligado, ele prova três coisas binárias: o tema do nome bate com a
   luminância medida, o par claro/escuro realmente difere, e um recorte
   declarado não está claro no tema escuro. Contraste "feio", título colado e
   estética continuam sendo trabalho de quem olha.
2. **O harness não interrompe tool call.** Isso é hook do alvo; aqui há o
   julgamento (`--expectations`, exit 2).
3. **O harness não publica nada.** O resumo para o card é rascunho.

## Verificação de pixel (`visual.pixels`)

Desligada por default — o alvo liga quando quer. Quando ligada:

| Regra | O que detecta | Exemplo real |
| :--- | :--- | :--- |
| `theme-mismatch` | arquivo diz `escuro` mas a imagem é clara | captura trocada por engano |
| `theme-not-applied` | par claro/escuro com luminância quase igual | tema não aplicado na tela |
| `region-light-in-dark` | recorte declarado (>50% claro) no tema escuro | o "modal branco no escuro" |

**Limiares vêm da medição real**, não de palpite: em 21 capturas de auditoria
real, o escuro ficou em 33–57 e o claro em 136–246. Por isso o default é
`darkMaxLuminance: 100` / `lightMinLuminance: 120` — o limiar de 200 marcaria
imagem boa como trocada (tela clara com modal escurece a média para 136).

**Medição vence convenção:** a largura real do PNG (1366×768) satisfaz a
exigência de largura mesmo que o nome do arquivo não repita `1366`.

O que **não** faz: OCR, segmentação, julgamento estético. Falso positivo em
massa faz o auditor desligar o check — e aí o ganho é zero.


## Como validar este módulo

```bash
npm run check          # 17 checks do ciclo, contra fixtures reais:
                       #   plano de 25 CTs, laudo de auditoria, 21 capturas
npm run check:mutation # a TESE: 8 mutações num workspace real (mais lento;
                       # roda 9 cópias — por isso fica fora do `check`)
```

Cada check tem **mutação negativa**: apagar o print escuro, remover o
`inspecao.md`, tirar o 1366, apagar um CT do laudo — todos têm de reprovar.
Portão que só sabe dizer "ok" é decoração.

`check:mutation` é a prova mais forte: copia um workspace de auditoria REAL,
deixa o portão verde, e então aplica **8 mutações** — cada uma tem de
reprovar:

| Mutação | O que remove | Pendência esperada |
| :--- | :--- | :--- |
| M1 | captura de CT + seu `n/a` | `theme` / `inspection` |
| M2 | `inspecao.md` | `inspection` |
| M3 | resultado de um CT | `result` |
| M4 | uma seção do laudo | `section` |
| M5 | — (adiciona "Quer que eu…?") | `ends-with-question` |
| M6 | área de impacto sem CT | `impact` |
| M7 | — (nomeia captura clara como "escuro") | `pixel` |
| M8 | `execucoes.log` | `execution` |

**8/8 reprovam.** Se uma deixar de reprovar, o portão virou carimbo.

