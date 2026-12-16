---
id: "AUD-008"
titulo: "Autonomia do harness: gate de maquina decide quando o alvo autoriza (--auto)"
tipo: Improvement
persona: Mantenedor do ai-harness / time que quer o ciclo automatico
prioridade: ALTA
origem: pedido do usuario (16/12/2026) - harness automatico sem medir/aprovar manualmente
estado: skeleton
---

## História

Como mantenedor do harness, quero que o ciclo rode automaticamente sem pausa humana
quando o alvo declarar `autonomy.enabled: true`: o gate de maquina (DoR/plano verde) aprova
e deixa rastro (`aprovado_por: harness:auto`, `aprovado_origem: auto`).

## Contexto

- `ai spec approve` e `ai plan approve` exigem TTY humano (environmentGuards).
- `ai build code --spec` exige spec `aprovado` com `aprovado_sha` (checkCodeGates).

## Regras de negócio

- RN-1: A aprovação da **spec** é o ÚNICO gate humano. Depois de `estado: aprovado`, o
  downstream (plano, código, auditoria, autenticação/remote-write) roda em auto — sem
  nova aprovação humana.
- RN-2: `autonomy.enabled: true` em `.harness/context.json` é opt-in adicional: libera
  `--auto` sem precisar do steps humano da spec.
- RN-3: Sem spec aprovada e sem `autonomy.enabled`, `--auto` é recusado (exit != 0).
- RN-4: A autorização de `remote-write` (publicar no card) considera `specApproved`:
  com a spec aprovada, não exige TTY nem arquivo de autorização (source `spec-aprovada`).
- RN-5: o rastro fica no frontmatter (`aprovado_origem: auto`) e no Histórico.

## Critérios de aceite

- **CA-1** — If `autonomy.enabled` nao esta no alvo, then `--auto` shall ser recusado (exit != 0) e a spec continua `skeleton`.
  prova: `unit:scripts/check-autonomy.mjs`
- **CA-2** — When `autonomy.enabled: true` e `ai spec approve <id> --auto` roda sem TTY, the system shall aprovar a spec (estado `aprovado`, `aprovado_origem: auto`).
  prova: `unit:scripts/check-autonomy.mjs`
- **CA-3** — When `ai plan approve <id> --auto` roda com `autonomy.enabled`, the system shall registrar aprovacao do plano (G2) por `harness:auto`.
  prova: `unit:scripts/check-autonomy.mjs`
- **CA-4** — When `ai build code <task> --spec <id> --auto` roda com `autonomy.enabled`, the system shall aprovar a spec pelo gate de maquina e seguir (sem pausa humana).
  prova: `unit:scripts/check-autonomy.mjs`
- **CA-5** — When a spec ja esta `aprovado`, the system shall liberar `--auto` do plano/codigo e a autorizacao `remote-write` (sem TTY), mesmo sem `autonomy.enabled`.
  prova: `unit:scripts/check-autonomy.mjs`

## Não-objetivos

- Remover o gate humano (ele vira opt-in, nao some).
- Auto-aprovar sem `autonomy.enabled`.

## Histórico

- 2026-12-16: spec criada; `Autonomy.ts`, `applyAutoApproval`, `--auto` em spec/plan/code.
