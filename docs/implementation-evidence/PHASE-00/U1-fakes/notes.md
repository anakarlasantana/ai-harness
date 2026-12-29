# U1 — notas sobre o que foi e o que NÃO foi verificado

## Verificado
- Os 4 dublês (`FakeProvider`, `FakeMcpServer`, `FakeKiroCli`, `FakeHttpLlm`)
  respondem como a spec 3.4 define (texto, tool call, erro com status, atraso,
  match, fallback, registro de chamadas, isError, servidor que sai na partida,
  pseudo-JSON do Kiro, formato OpenAI/Claude).
- `FakeMcpServer` é exercitado pelo `McpClient` REAL do harness (stdio), o que
  prova a compatibilidade com o SDK e não um mock circular.
- Cancelamento por `AbortSignal` agora observa o `clearTimeout` diretamente
  (timers injetados no construtor do `FakeProvider`).
- As 4 mutações negativas foram reaplicadas e reexecutadas nesta retomada:
  1. remover `throw err` → reprova ("erro com status");
  2. remover `appendFileSync` do CallTool → reprova ("registra as chamadas recebidas");
  3. remover `isError: true` → reprova ("isError devolvido");
  4. remover `clearTimeout(t)` → reprova ("abort chama clearTimeout exatamente 1x").
- `npm run check:fakes` (via package.json) executa e sai com EXIT 0.

## NÃO VERIFICADO
- O `check:fakes` NÃO foi integrado à contagem "vinte e sete `tudo ok`" do
  `AGENTS.md` porque essa contagem já estava divergente do `check:all` real
  (~87 comandos) antes desta sessão; a reconciliação é decisão de governança e
  foi registrada em `deviations.md`.
- Nenhum `npm run check` COMPLETO (a cadeia `check:all` inteira) foi reexecutado
  nesta unidade — só o `check-fakes` isolado. O `npm run check` completo é
  critério do gate da fase, não requisito por unidade.

