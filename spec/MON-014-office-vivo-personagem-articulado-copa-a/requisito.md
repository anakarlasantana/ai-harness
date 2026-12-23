---
id: MON-014
titulo: Office vivo — personagem articulado, vida idle e escritorio real
tipo: Improvement
persona: Quem abre o monitor para acompanhar a demanda no escritorio 3D
prioridade: ALTA
origem: inspirado em agent-office-3d (MIT, reimplementado); pedido de 23/12/2026
estado: aprovado
aprovado_por: Ana Karla Santana
aprovado_conta: ""
aprovado_em: 2026-12-23T19:32:43.283Z
aprovado_sha: fa9eef5729ef8e6d20ec285f23882893ac85132ceaed8f32f82be79cb756987b
avisos_aceitos: 'CA-1: prova será conferida em ai verify proofs (após a implementação) | CA-2: prova
  será conferida em ai verify proofs (após a implementação) | CA-3: prova será conferida em ai
  verify proofs (após a implementação) | CA-4: prova será conferida em ai verify proofs (após a
  implementação) | CA-5: prova será conferida em ai verify proofs (após a implementação) | CA-6:
  prova será conferida em ai verify proofs (após a implementação) | CA-7: prova será conferida em ai
  verify proofs (após a implementação) | CA-8: prova será conferida em ai verify proofs (após a
  implementação) | seção "## Não-objetivos" ausente'
aprovado_terminal: "false"
aprovado_origem: declarado
plano_aprovado_por: dispensado
plano_aprovado_conta: ""
plano_aprovado_em: 2026-12-23T19:32:44.648Z
plano_sha: 666c6b9d2d31f8a95e35423fe4986e1f69b264e98c87f58234cd32f4503a5217
plano_risco: sem-risco
plano_terminal: "false"
---

## História

Como mantenedor, quero um escritorio **vivo**: quando o harness trabalha, os
agentes trabalham (sentados, digitando); quando nao ha trabalho, eles **vivem o
escritorio** — copa/cafeteria conversando em grupo, banheiro, academia, gato,
descanso. A paleta atual (salas coloridas por squad) continua.

## Contexto (medido em 23/12/2026)

- Inspiracao: `jefferysha0627/agent-office-3d` (MIT) — conceito reimplementado
  (nao copiado): personagem articulado, maquina de estados idle, pontos de
  atividade (cafe, lanche, esteira, halteres), gato, poses.
- Hoje (MON-013) o avatar e capsula+esfera+2 bracos; `idle` fica parado no lugar.
- Escritorio atual: 8 salas coloridas em grade 3x3, GLTF CC0, luz/sombra, piso.

## Regras de negocio

- RN-1: paleta atual mantida (8 squads coloridas); do agent-office-3d vem o
  estilo do personagem e a vida/organizacao da sala.
- RN-2: personagem **articulado** (quadril, tronco, cabeca, bracos, cotovelos,
  pernas, joelhos) — geometria procedural, sem asset extra.
- RN-3: **trabalhando** (phase ativa: thinking/reading/writing/testing/
  reviewing/reporting) = sentado na mesa, digitando. **Ocioso** (idle/done) =
  "vivendo o escritorio": escolhe uma atividade, **anda** ate o ponto, fica e
  **volta**.
- RN-4: pontos da sala: **copa/cafeteria** (cafe, lanche e **conversa em grupo**
  com outros idle), **banheiro**, **academia** (esteira/halteres), alem de
  descanso no assento (dormir/alongar/celular/olhar janela).
- RN-5: ao voltar a trabalhar ou ser bloqueado (error), o agente **corre** ate a
  mesa; bloqueado levanta a **bandeira**.
- RN-6: um **gato** passeia entre agentes ociosos.
- RN-7: o escritorio continua isometrico, 0 credito, so le `AgentEvent` v1;
  `prefers-reduced-motion` desliga animacao; fallback tecnico preservado.
- RN-8: checks atuais verdes; `check-office-life` novo com mutacao negativa.
- RN-9: a org. nao quebra MON-011/013 (gerente, GLTF, sombra, piso).

## Criterios de aceite

- **CA-1** — When a cena e montada, the system shall ter personagem articulado (quadril, tronco, cabeca, bracos, cotovelos, pernas, joelhos) e nao capsula.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-2** — When o agente esta trabalhando, the system shall senta-lo na mesa digitando; when ocioso, the system shall dar pose de vida (dormir/alongar/celular/janela).
  prova: `unit:scripts/check-office-life.mjs`
- **CA-3** — When o agente vira ocioso, the system shall escolher uma atividade (assento, copa, banheiro, academia) e andar ate o ponto, voltando depois; agentes na copa conversam em grupo.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-4** — When o agente volta a trabalhar ou e bloqueado (error), the system shall correr ate a mesa e levantar a bandeira de bloqueio.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-5** — When a sala e montada, the system shall ter copa/cafeteria, banheiro, academia (esteira/halteres) e um gato que passeia.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-6** — When a paleta e conferida, the system shall manter as 8 salas coloridas por squad.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-7** — When `npm run check` roda, the system shall manter os checks atuais e o `check-office-life` novo com mutacao negativa.
  prova: `unit:scripts/check-office-life.mjs`
- **CA-8** — When capturas sao geradas (Playwright/Chrome), the system shall mostrar o escritorio vivo (personagens, copa, banheiro, academia, gato) e salvar a evidencia.
  prova: `unit:scripts/check-office-life.mjs`

## Nao-objetivos

- Copiar o codigo do agent-office-3d (reimplementamos; credito no doc).
- Trocar a paleta atual pelo branco do repositorio.
- Trocar Three.js/bundler ou mudar o contrato `AgentEvent` v1.
- Minecraft / jogo embutido.

## Histórico

- 2026-12-23T19:32:43.283Z — aprovado por Ana Karla Santana <sem conta> (Notebook, origem declarado); sha fa9eef5729ef; avisos aceitos: 9
