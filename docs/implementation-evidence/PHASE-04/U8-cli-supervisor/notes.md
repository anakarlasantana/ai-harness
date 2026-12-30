# PHASE-04 U8 — CLI `ai run start --supervisor auto|off`

## Entregue
- `ai run start` ganhou `--supervisor auto|off` (padrão `off` até o gate, spec 3.9).
  Com `auto`, a `Triage` determinística decide: `complex` → supervisor on; e o
  resultado vai no JSON (`triage`, `supervisor`).
- `docs/glossario.md`: linha do `ai run start` atualizada (mesmo nome de comando).
- `check-run-cli` (4 ok) cobre `--supervisor auto` + `triage` no JSON; `check-cli` 78.
