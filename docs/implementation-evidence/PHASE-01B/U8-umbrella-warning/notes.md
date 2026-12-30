# U8 (PHASE-01B) — notas

## Verificado
- `security.sandbox.chat='required'` + `HARNESS_SANDBOX != 1` → aviso no umbrella.
- check-umbrella: U8 verde.

## NÃO VERIFICADO
- O lançador `ai ops chat-sandbox` (que define HARNESS_SANDBOX=1) é a U7 — ainda não
  existe; a U8 só entrega o aviso (o `umbrella check` é o que cobra).
- A leitura do evento `session_start` (marca HARNESS_SANDBOX) não foi feita: uso o
  `process.env.HARNESS_SANDBOX` do próprio processo do check (o umbrella roda fora
  o lançador). Se o requisito pedir inspecionar o evento, fica como refinamento.
