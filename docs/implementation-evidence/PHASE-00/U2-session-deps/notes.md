# U2 — notas sobre o que foi e o que NÃO foi verificado

## Verificado
- `runStageForTest` com `deps.providerFactory = FakeProvider` executa `review` e
  `code` e grava `status`, `executionTrace` (≥1 entrada) e `cost` (≥1 entrada)
  na tarefa (fixture isolada em `mktemp -d`, sem modelo pago).
- Check estático: a injeção é POR CÓDIGO. `providerFactory` só aparece em
  `deps.providerFactory`; nenhuma variável de ambiente, flag de CLI ou campo de
  contrato escolhe o dublê; o módulo não importa/instancia `FakeProvider`.
- Mutação negativa: remover `deps.providerFactory` reprova o check (exit=1).
- `runStageForTest` e `SessionDeps` exportados no `dist` (build limpo).

## NÃO VERIFICADO
- `npm run check` completo (cadeia inteira) roda em background e o resultado é
  consolidado no gate da fase — a confirmação do verde completo está em
  `output.txt` + log do check.
- A injeção `mcpManagerFactory` e `now` existem no `SessionDeps`, mas o check
  atual só exerce `providerFactory` e `now`. A `mcpManagerFactory` não tem
  asserção de mutação própria ainda (fica para aprofundar em unidade posterior
  ou no gate da fase, se necessário).
- A contagem "vinte e sete `tudo ok`" do `AGENTS.md` continua divergente do
  `check:all` real (pré-existente; registrado em `deviations.md`).
