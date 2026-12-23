---
id: MON-012
titulo: Escritorio 3D com three local (sem CDN) para validar visual
tipo: Improvement
persona: Quem abre o monitor para ver o escritorio 3D
origem: "validacao visual de 23/12/2026 (canvas vazio em headless: CDN do three nao carrega offline)"
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-23T18:09:55.593Z
aprovado_sha: af4728982c3ff5a50a2ddf41196df75f76dfe7189f8f3bd111306f7fa92724c0
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
plano_aprovado_por: dispensado
plano_aprovado_conta: ""
plano_aprovado_em: 2026-12-23T18:09:56.737Z
plano_sha: d2e5893f3534d4be3041a2104df51e36c1676f9c89113a5c9b26260d9a62f37f
plano_risco: sem-risco
plano_terminal: "false"
---

## História

Como mantenedor, quero que o escritório 3D carregue o Three.js **do próprio
servidor** (sem depender da internet), para a tela renderizar em qualquer máquina
e a validação visual (captura) funcionar offline.

## Contexto (medido em 23/12/2026)

- O `CAMPUS_HTML` usa importmap com `https://cdn.jsdelivr.net/npm/three@0.170.0/...`.
- Em Chrome headless sem rede, o canvas `#office` fica vazio (148 KB de captura
  sem 3D) e a visão técnica assume. A MON-011 não conseguiu validar os CAs 1..10
  visualmente por isso.
- `three@0.170.0` está disponível no npm nesta máquina.
- `check-agent-event.mjs` e `check-office-scene.mjs` exigem o importmap com
  `three@0.170.0` e `three/addons/` no HTML.

## Regras de negócio

- RN-1: o dashboard serve o `three` local em `/vendor/three/` (module + addons),
  do pacote `three` instalado; o importmap aponta para `/vendor/three/` (o
  `<script type="importmap">` continua, agora com URLs locais).
- RN-2: se o vendor local não existir, cai para o CDN e depois para a visão
  técnica (fallback em 3 níveis), sem erro no console.
- RN-3: zero bundler; o `three` é uma dependência normal no `package.json` e é
  servido como arquivo estático (somente leitura).
- RN-4: o 3D continua 0 crédito, sem alterar `AgentEvent` v1.

## Critérios de aceite

- **CA-1** — When o dashboard sobe, the system shall servir `three` local em `/vendor/three/` e o importmap do HTML apontar para lá.
  prova: `unit:scripts/check-three-local.mjs`
- **CA-2** — When o vendor local falta, the system shall cair para o CDN e depois para a visão técnica, sem quebrar.
  prova: `unit:scripts/check-three-local.mjs`
- **CA-3** — When `npm run check` roda, the system shall manter os checks verdes (inclusive os que exigem `three@0.170.0` e `three/addons/`) e um check novo com mutação negativa.
  prova: `unit:scripts/check-three-local.mjs`
- **CA-4** — When capturas do escritório são geradas em headless, the system shall renderizar o canvas `#office` (3D) sem depender de CDN.
  prova: `unit:scripts/check-three-local.mjs`

## Não-objetivos

- Trocar o Three.js por outra lib ou bundler.
- Mudar a cena/gerente (MON-011).
- Publicar fora de 127.0.0.1.

## Histórico

- 2026-12-23T18:09:55.593Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha af4728982c3f; avisos aceitos: 4
