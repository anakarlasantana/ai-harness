# U4 — notas

## Verificado
- 5 checks de caracterização passam: openai-provider, claude-provider,
  kiro-provider, context-assembler, endpoint-resolver.
- `FakeHttpLlm` foi corrigido para um servidor HTTP fiel (`content-length` +
  `connection: close`) — sem isso o SDK `openai` (undici) lia `Premature close`
  e re-executava. O `check-fakes` (U1) continua verde após a mudança.
- Comportamentos `@legacy` fixados: kiro `spawnSync` bloqueia o event loop;
  context-assembler injeta o conteúdo do repo sem envelope de dado confiável.
- 5/5 mutações negativas reprovam.
- `npm run check` completo: 85 `tudo ok`, 0 falhas.

## NÃO VERIFICADO
- O `@legacy` "sem AbortSignal" do claude (spec 3.6) não foi explicitamente
  fixado: o `completion` do ClaudeProvider usa `fetch` sem `signal` (sem
  timeout), mas a asserção formal de "não passa AbortSignal" fica para a fase
  que tratar o tema (não há comportamento observável determinístico fácil).
- O `@legacy` "timeout de 120s" do openai (simulado com relógio) não foi
  exercitado por ser de tempo longo; fica registrado como pendência de inversão.
- Cobertura (catraca) é U5; não medida aqui.
