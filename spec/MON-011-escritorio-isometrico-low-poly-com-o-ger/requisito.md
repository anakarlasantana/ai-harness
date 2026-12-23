---
id: MON-011
titulo: Escritório isométrico low-poly com o gerente que delega
tipo: Improvement
persona: Quem acompanha demandas conduzidas pelo chat (gerente + agentes)
prioridade: ALTA
origem: validação do monitor em 23/12/2026 (escritório 3D sem leitura clara; gerente fazendo o
  trabalho de outros)
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-23T17:58:42.335Z
aprovado_sha: ff0fd29b9473b78cddbab6d0362d3ed7a23dc23be57e741a2458a9ddb05b1a11
avisos_aceitos: "CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação) | CA-9: prova será conferida em ai verify proofs (após a implementação) | CA-10:
  prova será conferida em ai verify proofs (após a implementação)"
aprovado_terminal: "false"
aprovado_origem: declarado
plano_aprovado_por: Ana Karla Santana
plano_aprovado_conta: ""
plano_aprovado_em: 2026-12-23T17:58:43.027Z
plano_sha: bc555f9b2b48ea602378b46a12933a8feecf0db9f676d3194ad8c65312d48b7b
plano_risco: 4 tarefas (limite 3 sem G2)
plano_terminal: "false"
---

## História

Como mantenedor do harness, quero um escritório 3D isométrico com cara de jogo:
salas coloridas e mobiliadas, um gerente no centro que entrega o trabalho ao
agente certo e caminha com ele até a sala dele. Assim qualquer pessoa entende,
em segundos, quem está fazendo o quê — sem ler log nem texto técnico.

## Contexto (medido em 23/12/2026)

- O escritório atual é Three.js puro via importmap CDN (`three@0.170.0`), caixas
  e sprites de texto, dark. A captura em Chrome headless saiu sem o 3D (canvas
  vazio), então o visual não foi validado em tela.
- O contrato `AgentEvent` v1 já tem tudo para desenhar o movimento: `agentId`,
  `parentId`, `handoff {from,to}`, `stageOrigin` (declarada/delegada/inferida),
  `squad`, `phase`, `stage {from,to,state}` e `error`.
- A MON-009 mostrou que o orquestrador faz `code` e `review` sem delegar
  (`delegatedStage` sempre false): ação para o gerente delegar é parte desta
  entrega (o gerente é o orquestrador do chat).
- Restrição de harvester: `scripts/check-agent-event.mjs` prende o HTML atual
  por substring (importmap, `id="office"`, `new THREE.Scene`, `OrbitControls`,
  `SQUADS = [...]`, `EventSource('/events')`, `hud-*`, `aria-label`, etc.). Toda
  troca precisa manter esses contratos ou atualizar o check com mutação.

## Regras de negócio

- RN-1: o escritório é um palco 3D isométrico low-poly, em Three.js, com
  câmera isométrica (ortográfica ou perspective fixa), luz suave, paleta
  clara e cada `squad` numa sala com piso, parede, placa e mobiliário.
- RN-2: o gerente (`harness-orchestrator@*`) fica numa sala central. Quando a
  sessão delega a um agente de etapa (`subagent`/`use_subagent`/`Task`),
  o gerente caminha até a mesa do agente, entrega um cartão com a demanda e o
  agente usa a própria sala; o percurso é uma animação (lerp + curva), com um
  ícone/texto de passo curto ("entrega a demanda").
- RN-3: sem delegação (o gerente fez o trabalho), o gerente fica na sala
  central com um aviso visível ("fez sem delegar"); ninguém é movido para o
  lugar de outro.
- RN-4: o escritório continua 0 crédito e só lê: os eventos são os mesmos
  `AgentEvent` v1 (aditivos, opcionais). Nada altera `RunResult`/custos.
- RN-5: sem WebGL, sem CDN ou com `prefers-reduced-motion`, cai na visão
  técnica atual (`#rooms`), sem erro no console; o `prefers-reduced-motion`
  desliga a animação e os estados ficam legíveis.
- RN-6: o palco nunca fica vazio: `?demo=1`/botão Demo simula uma delegação
  completa (gerente → agente → sala → concluído) no cliente.
- RN-7: os assets do cenário são gerados em código/Canvas (0 binário no git),
  ou entram por um `assets/` local com licença CC0 documentada; nada de
  dependência nova no `package.json` além do `three` já usado.
- RN-8: genérico: nada de nome de produto em `src/`; a sala usa o `squad` e o
  nome do agente do evento. Só o cenário é da fábrica.
- RN-9: 3D ⇄ visão técnica continuam a mesma página (`view-3d`/`view-technical`)
  e o HUD com painel Agora, timeline e alertas (MON-009) seguem ao lado.
- RN-10: performance: DPR limitado a 2, loop pausado em aba oculta, teto de
  agentes animados; sem post-processing.

## Critérios de aceite

- **CA-1** — When a tela abre, the system shall mostrar o escritório isométrico low-poly com salas por squad (piso, parede, placa e mobiliário) e o gerente na sala central.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-2** — When a sessão delega a um agente de etapa, the system shall animar o gerente até a mesa do agente e o percurso gerente → sala do agente durante a ajuda.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-3** — When o gerente escreve código sem delegar, the system shall mostrá-lo na sala central com o aviso "fez sem delegar", sem mover para a sala de outro.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-4** — When o agente entra em erro, the system shall sinalizar a sala/agente com cor e ícone de erro e o motivo no foco, mantendo o estado legível no 3D e na visão técnica.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-5** — When o Three/CDN/WebGL falha ou o reduced-motion está ativo, the system shall cair na visão técnica sem erro no console e sem animação.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-6** — When o botão Demo/`?demo=1` é acionado, the system shall simular a delegação completa (gerente, agente, sala, conclusão) no cliente, 0 crédito.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-7** — When o usuário alterna 3D ⇄ visão técnica, the system shall preservar HUD, feed, timeline e conexão SSE.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-8** — When `npm run check` roda, the system shall manter os checks atuais verdes (incluindo os asserts MON-003) e um `check-office-scene` novo com mutação negativa.
  prova: `unit:scripts/check-office-scene.mjs`
- **CA-9** — When o gerente decide uma etapa de demanda vinculada (`code`/`review`), the system shall delegar ao agente da etapa (prompt do orquestrador) e o monitor mostrar a delegação.
  prova: `unit:scripts/check-orchestrator-delegation.mjs`
- **CA-10** — When capturas do escritório são geradas (claro e escuro/técnico), the system shall medir pixel/largura e passar no `check-pixel` sem depender de CDN.
  prova: `unit:scripts/check-office-scene.mjs`

## Não-objetivos

- React Three Fiber, Drei, Babylon, Spline ou bundler.
- WebSocket, banco novo, assets binários pesados ou CDN além do `three` do importmap.
- Alterar `AgentEvent` v1, `RunResult`, `executionTrace` ou custo.
- Controlar o agente pela tela (pausar/aprovar/mandar mensagem).
- Reescrever a visão técnica; ela continua como fallback.

## Histórico

- 2026-12-23T17:58:42.335Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha ff0fd29b9473; avisos aceitos: 10
