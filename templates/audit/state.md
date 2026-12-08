# <ID> — <título da demanda>

> Modelo de estado do `ai-harness` (`.harness/state/<ID>.md`). Três arquivos,
> três donos: este (humano + agente), `.harness/tasks/<id>.json` (máquina) e
> `.harness/memory/lessons/` (lições). Decisão registrada aqui **não se
> rediscute** — é o que permite retomar noutro dia sem perder contexto.

Tasks: <ids e estado>.
Branch: `<branch>` (<hash>) · Repos: <repos>.

## Decisões

- <AAAA-MM-DD> <decisão> (origem: <comentário/conversa>).

## Pendências

- <o que falta e de quem depende>

## Última execução (<AAAA-MM-DD HH:MM>, <ferramenta>)

- Prompt: "<resumo>"
- HEAD: <hash>
- Mudou: <arquivos, sem commit>
- Testes: <uma linha por suíte>
- Auditoria: <decisão + caminho do laudo>
- Próximo passo: <…>

## Auditorias

<!-- `ai verify audit --state` acrescenta aqui, uma linha por execução -->
