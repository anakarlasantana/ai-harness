# PHASE-01B U4 — T-SBX-03 (`agent-cli` com o kiro-cli real)

## Resultado: BLOCKED (medido em 30/12/2026 · kiro-cli 2.16.2 · bubblewrap 0.9.0)

O teste foi executado no perfil `agent-cli` (bwrap, `--share-net`, `$HOME` tmpfs):

1. `kiro-cli --version` dentro do bwrap: **funciona** (2.16.2).
2. `kiro-cli chat --no-interactive 'responda ok'` dentro do bwrap: **"Failed to open browser
   for authentication"** — tenta o fluxo SSO de navegador porque `~/.kiro` não é visível.
3. Montando `~/.kiro`, `~/.aws` e `~/.local/share/kiro-cli` como **somente leitura**:
   **"Read-only file system (os error 30)"** — o kiro-cli precisa ESCREVER no estado do SSO/cache.
4. Fora do bwrap, `kiro-cli chat --no-interactive`: `EXIT=0` mas o corpo voltou
   **"Monthly request limit reached"** (conta do Kiro sem quota; reseta 01/01).

## Conclusão
- O SSO do Kiro **não funciona no bwrap** com `$HOME` tmpfs e estado somente leitura — a
  **HIPÓTESE** da PHASE-01B se confirmou: **T-SBX-03 BLOCKED** (agora **medido**, não hipótese).
- `CliAgentRuntime` permanece **não entregue** (critério 8 da PHASE-04), com motivo medido.
- O benchmark real (6.4) também não roda hoje: a conta do Kiro está sem quota até 01/01.
