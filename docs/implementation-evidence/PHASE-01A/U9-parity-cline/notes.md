# U9 paridade Cline (H10) — notas

## Verificado
- `ClineAgentSync.TOOLS_BY_STAGE`: qa/review/debug/webperf/audit sem `bash`;
  `code` mantém `bash`. `check-cline-agents` ampliado (paridade).

## NÃO VERIFICADO
- **Claude**: o harness não gera agentes por etapa com `tools`/`shell` para o
  Claude (só hooks em `.claude/settings.json`) — o conceito H10 não se aplica lá.
- O IN foi sincronizado para o Kiro (`.kiro/agents`); o Cline do IN (`.cline/agents`)
  não foi re-emitido nesta correção (o `ai ops cline sync-agents` do alvo fica a
  cargo de quem usar o Cline). A paridade é garantida na FONTE (o gerador).
