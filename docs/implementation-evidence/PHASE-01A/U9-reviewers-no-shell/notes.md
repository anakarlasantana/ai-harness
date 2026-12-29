# U9 (PHASE-01A) — notas

## Verificado
- Os 5 agentes de H10 perdem `shell` (`tools: ['read']`): context-gatherer,
  risk-analyst (testados direto), adr-reviewer, architecture-reviewer,
  estimation-analyst (via o mesmo `SEM_SHELL`).
- `test-engineer` mantém `shell` (testa).
- `check-kiro-agents` ampliado verde.

## NÃO VERIFICADO
- A geração no IN (`ai ops kiro sync-agents --emit`) e o `ai ops umbrella check`
  no alvo (spec 3.7.10) são "mudanças no alvo" — não aplicadas aqui (fora do repo
  do harness, com backup e diff aprovado pelo responsável).
- O `ClineAgentSync` equivalente (Cline) não foi alterado (a spec cita "equivalente
  em ClineAgentSync"); fica como aceite do gate.
