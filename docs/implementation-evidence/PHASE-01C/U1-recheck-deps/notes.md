# PHASE-01C passo 1 — reconferência de dependências (sem versão maior)

## O que o passo pede
`npm audit --omit=dev` sem crítico/alto e, de novo, as atualizações de patch/minor
**dentro das faixas atuais** (o grosso foi entregue na PHASE-01A/U10).

## Reconferência (zero versão maior)
- `npm audit --omit=dev`: **total=0** (0 crítico, 0 alto, 0 moderado, 0 baixo).
- `npm outdated` mostra só `wanted` (patch) dentro da faixa: `@types/node` 22.20.5→22.20.8
  e `tsx` 4.23.15→4.23.18. Aplicados com `npm update @types/node tsx`.
- Fora da faixa (não aplicado de propósito — seria versão maior): `commander` 12→15,
  `dotenv` 16→18, `typescript` 5→7, `@types/node` 22→26.
- `npm ls --depth=0` final: sdk 1.32.3, @types/node 22.20.8, c8 12.0.0, commander 12.1.0,
  dotenv 16.6.1, tsx 4.23.18, typescript 5.9.3, yaml 2.9.1, zod 4.6.7.
- `npm audit --omit=dev` depois: **found 0 vulnerabilities**; `typecheck` e `build` EXIT 0.

## Observação
Não houve mudança de maior versão neste passo (é o que a spec manda). Os 4 `latest`
acima da faixa ficam registrados como decisão para uma etapa futura, não para a 1C.
