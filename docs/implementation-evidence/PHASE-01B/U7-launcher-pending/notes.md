# U7 (PHASE-01B) — notas

## Verificado
- DSH-01: POST /api/pending → 405 (somente leitura).
- DSH-02: GET /api/pending lista a spec pendente (estado skeleton).
- `ai ops chat-sandbox --help` e registro no glossário (check-cli ok, 73 comandos).
- chat-sandbox: probe do bwrap antes de lançar (falha fechada), define HARNESS_SANDBOX=1.

## NÃO VERIFICADO
- LCH-01 (lançador aplica o perfil agent-cli e falha fechado se bwrap não subir) não
  tem teste automatizado que suba o kiro-cli real; o caminho `probe()` é o gate.
- O perfil `agent-cli` (montagens do Kiro/SSO) é a U4 (KiroProvider async + HIPÓTESE);
  o lançador já usa o perfil, mas o SSO no bwrap não foi testado (T-SBX-03).
- `/api/pending` não inclui ainda "autorizações de frase vigentes" (só aprovações
  pendentes + bloqueios do guard); fica como refinamento.
