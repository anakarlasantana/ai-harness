# PHASE-00 — autorização de início

- Data: 29/12/2026 11:01 (horário local).
- Decisão do responsável: **AUTORIZADA** a Fase 00 — Baseline. **BLOQUEADA** a Fase 01A — Security Core.
- Autorização para começar ≠ aprovação (`PASSED`). O gate é avaliado pelo responsável com as evidências.

## Condições registradas
1. Preservar o estado atual: nenhuma mudança de funcionalidade além do previsto na Fase 0.
2. Provider injetável por código; nenhuma variável de ambiente escolhe provider falso.
3. Caracterizar os comportamentos atuais, inclusive `@legacy`, sem mascarar falhas.
4. Cobertura real registrada, sem confundir execução de testes com prova de segurança.
5. Instrumentação: etapas identificadas e métricas disponíveis; não inventar tokens, custos ou tempos.
6. Rastreabilidade: arquivos alterados, comandos, resultados, falhas e desvios.
7. Não começar a Fase 01A.

## Desvio confirmado
`cross-spawn`, `hono` e SDK MCP ficam na 01A. Não antecipar na Fase 0.

## Ressalva do responsável
A autorização considera o relatório apresentado, não uma revisão linha a linha das specs.
