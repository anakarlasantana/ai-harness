# U5 — notas

## Verificado
- `coverage-report.mjs` gera `coverage-baseline.json` com 11 módulos-alvo da
  seção 3.2, usando NODE_V8_COVERAGE + `c8` (mapeia dist/*.js -> src/*.ts).
- Métricas reais: statements/branches/functions por módulo (ex.: RetryPolicy 233
  statements, KiroProvider 273, Orchestrator 546).
- `check-coverage-ratchet.mjs` passa quando a cobertura não regride.
- Mutação negativa (COV-02): esvaziar um check reduz a cobertura e reprova.

## NÃO VERIFICADO
- A catraca NÃO entra no `check:all` (é lento: re-roda 13 checks + c8). Roda no
  gate da fase (critério 6 da 3.7).
- O `npm audit --omit=dev` (U7) não foi reexecutado aqui; o `npm install c8`
  reportou 8 vulnerabilidades no total (dev), mas `c8` é devDependency e não vai
  para produção.
- A contagem "vinte e sete `tudo ok`" do AGENTS.md segue divergente (registrado).
