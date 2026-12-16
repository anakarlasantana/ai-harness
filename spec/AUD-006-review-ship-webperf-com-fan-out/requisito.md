---
id: "AUD-006"
titulo: "Review, ship e webperf com fan-out no agente Kiro e webperf ganha especialistas"
tipo: Improvement
persona: Mantenedor do ai-harness
prioridade: ALTA
origem: diagnostico (16/12/2026) - review/ship tinham fan-out so no CLI; webperf com 0 specialists
estado: skeleton
---

## História

Como mantenedor do harness, quero review/ship/webperf com o mesmo fan-out da auditoria
(tanto no CLI quanto no agente Kiro) e `webperf` com especialistas (arquitetura + revisao).

## Contexto

- `review.specialists`=2 (security-auditor, architecture-reviewer); `ship.specialists`=3
  (code-reviewer, security-auditor, web-performance-auditor); `webperf.specialists`=0.
- Os agentes Kiro de review/ship nao tinham `subagent` (AUD-002 resolve).

## Regras de negócio

- RN-1: `webperf` ganha 2 specialists (architecture-reviewer, code-reviewer).
- RN-2: review/ship/webperf no CLI usam runFanOut (runStage) e no Kiro via subagent (AUD-002).

## Critérios de aceite

- **CA-1** — When `ai build webperf <task>` e executado, the system shall usar `runFanOut` com os 2 especialistas de webperf.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-2** — When `ai build review`/`ship` rodam, the system shall usar `runFanOut` com os especialistas da etapa.
  prova: `unit:scripts/check-flow-fanout.mjs`
- **CA-3** — When os agentes Kiro de review/ship/webperf sao gerados, the system shall ter `subagent` + `availableAgents`.
  prova: `unit:scripts/check-kiro-agents.mjs`

## Não-objetivos

- Mudar os modelos de review/ship (ja em byStage).

## Histórico

- 2026-12-16: spec criada; webperf ganhou specialists; agents via AUD-002.
