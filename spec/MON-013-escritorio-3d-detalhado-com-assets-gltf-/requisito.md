---
id: MON-013
titulo: Escritorio 3D detalhado com assets GLTF CC0 e iluminacao
tipo: Improvement
persona: Quem abre o monitor para acompanhar a demanda no escritorio 3D
prioridade: ALTA
origem: pedido de 23/12/2026 (escritorio de caixas; referencia de plano de escritorio isometrico detalhado)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-23T18:49:47.790Z
aprovado_sha: 74181f7e82f4255388cc6cc772f289122320ee86216ad0aedd96b0e95dcb1de4
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
plano_aprovado_por: dispensado
plano_aprovado_conta: ""
plano_aprovado_em: 2026-12-23T18:49:48.654Z
plano_sha: a94f5998236bc2b25ea0e55e743f15794fd57e50e3dc22e85e162318fd480151
plano_risco: sem-risco
plano_terminal: "false"
---

## História

Como mantenedor do harness, quero que o escritório 3D pareça um **plano de
escritório isométrico de jogo** — móveis de verdade, luz e sombra, piso por
zona e personagens — em vez de caixas sem detalhe, para a tela transmitir valor
em apresentação e deixar claro quem faz o quê.

## Contexto (medido em 23/12/2026)

- A cena (MON-011/012) usa caixas e pla­nos: mesas escuras de 2 tons, 1 adorno por
  sala, planta de icosaedro; `renderer.shadowMap.enabled = false`, sem ambiente,
  sem SSAO; o piso é plano cinza.
- `three@0.170.0` está local (/vendor/three/) e traz `GLTFLoader`,
  `RoundedBoxGeometry`, `RoomEnvironment`, `SSAOPass`, `OutlinePass`.
- Poly Haven (CC0) tem 522 modelos GLTF, inclusive `metal_office_desk`,
  `desk_lamp_arm_01`, `classic_laptop`, `Shelf_01`, `Sofa_01`, `ArmChair_01`,
  `modern_arm_chair_01`, `potted_plant_01/02/04`, `office_notepads`,
  `wall_clock`, `CoffeeCart_01`, `WoodenTable_01`, `drawer_cabinet`.
- Ventilação: não há npm de escritório pronto (pesquisa); o caminho é GLTF CC0
  carregado com `GLTFLoader` + técnicas do three puro.

## Regras de negócio

- RN-1: o escritório continua 3D isométrico (câmera ortográfica), 0 crédito e só
  lê `AgentEvent` v1; nada altera `RunResult`/custos.
- RN-2: os móveis são GLTF CC0 servidos localmente em `/vendor/models/` (sem
  CDN); se um modelo faltar, a sala cai para a primitiva atual — nunca quebra.
- RN-3: licença CC0 documentada (`vendor/models/LICENSES.md`), com origem de
  cada modelo (Poly Haven) e o tamanho total.
- RN-4: iluminação de dia com sombra suave (luz direcional `castShadow`),
  ambiente `RoomEnvironment` (sem HDRI) e oclusão de ambiente (`SSAOPass`)
  quando o pós-processamento estiver disponível; `prefers-reduced-motion`
  desliga animação e deixa o estado legível.
- RN-5: cada sala mantém identidade por `squad` (piso/cor/placa/prop); o
  gerente continua na sala central e a delegação move ele até a sala do agente.
- RN-6: o palco nunca fica vazio (`?demo=1`), e a visão técnica continua como
  fallback (sem WebGL/CDN).
- RN-7: genérico — nada de nome de produto no `src/`; nomes de modelo vivem na
  tabela de props (`src/` da fábrica, é o cenário da fábrica).
- RN-8: os checks atuais (MON-003, MON-011, MON-012) seguem verdes; um check
  novo prova o GLTF carregado, o fallback e as sombras/luz com mutação negativa.
- RN-9: os agentes ficam visíveis e animados (braçinhos/teclado); o nome em
  sprite só aparece ao focar o agente (menos poluição visual).
- RN-10: performance: DPR limitado a 2, loop pausado em aba oculta, sombra só
  no chão e nas paredes (não em cada objeto) para o SwiftShader aguentar.

## Critérios de aceite

- **CA-1** — When o dashboard sobe, the system shall servir os modelos CC0 em `/vendor/models/` e o `LICENSES.md` com a origem.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-2** — When uma sala é criada, the system shall montar os móveis pelo GLTF (mesa, cadeira, estante, planta, lâmpada) e cair para primitiva se o arquivo faltar.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-3** — When o escritório renderiza, the system shall ter luz direcional com sombra (`castShadow`), `RoomEnvironment` e oclusão (`SSAOPass`) opcional.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-4** — When o piso é desenhado, the system shall mostrar piso por zona (textura clara gerada em canvas) e o corredor/recepção central.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-5** — When o agente está ativo, the system shall mostrá-lo animado (teclado/pensar) e o nome só no foco (clique/hover), não sempre.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-6** — When falta o GLTF ou WebGL, the system shall manter a cena funcionando (primitiva/visão técnica) sem erro no console.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-7** — When `npm run check` roda, the system shall manter os checks atuais e um `check-office-detail` novo com mutação negativa.
  prova: `unit:scripts/check-office-detail.mjs`
- **CA-8** — When capturas do escritório são geradas (Chrome/SwiftShader), the system shall renderizar a cena detalhada e salvar evidência (PNG) sem CDN.
  prova: `unit:scripts/check-office-detail.mjs`

## Não-objetivos

- Trocar o Three.js por Babylon/Pixi/R3F ou adicionar bundler.
- Publicar fora de 127.0.0.1.
- Alterar `AgentEvent` v1, `RunResult` ou custos.
- Reescrever a visão técnica ou o fluxo do gerente (MON-011).

## Histórico

- 2026-12-23T18:49:47.790Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha 74181f7e82f4; avisos aceitos: 8
