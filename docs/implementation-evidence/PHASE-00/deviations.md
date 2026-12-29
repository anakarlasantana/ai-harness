# PHASE-00 — desvios e incidentes

## 2026-12-29 11:05 — suspeita de sobrescrita de `scripts/lib/fakes.mjs` (falso alarme)
- O que houve: a inspeção `ls scripts/lib` foi disparada **em paralelo** com a criação do arquivo e listou o arquivo recém-criado; pareceu que ele já existia.
- Verificação: `scripts/lib/` e `fakes.mjs` com o mesmo mtime/ctime (`2026-12-29 11:05:28.978286392 -0300`) → a pasta foi criada pela escrita; `git show HEAD:scripts/lib/fakes.mjs` não existe; nenhum script importava `lib/fakes`; nenhuma outra cópia no disco; o log da sessão mostra a escrita e o `ls` no mesmo lote.
- Conclusão: não havia arquivo anterior; nada foi perdido.
- Correção de processo: inspeção de destino antes de qualquer escrita, nunca no mesmo lote.

## 2026-12-29 11:53 — limpeza do worktree (artefatos efêmeros removidos)
- O que houve: o worktree acumulava artefatos de evidência regeneráveis (saídas de `check`, `npm audit`, `npm ls`, `env`, mutação) sob `docs/implementation-evidence/PHASE-00/`.
- Decisão do responsável: remover **apenas** os artefatos efêmeros/regeneráveis; manter specs e código.
- Removidos: `initial-state/{check-full.log,npm-audit.json,npm-ls.txt,env.txt,check-summary.txt,checks-ok.txt}` e `U1-fakes/{output.txt,mutants.txt}` (pastas vazias removidas em seguida).
- Mantidos: `authorization.md`, `deviations.md`, os 5 docs de planejamento da raiz, as 10 specs e `scripts/lib/fakes.mjs` + `scripts/check-fakes.mjs`.

## 2026-12-29 11:54 — correção do teste de cancelamento (mutante clearTimeout)
- O que houve: o mutante que remove `clearTimeout(t)` sobrevivia (exit=0) porque a asserção usava um snapshot frágil (`process.getActiveResourcesInfo().filter(x => x === 'Timeout')`), que infere o cancelamento em vez de observá-lo e é sensível a raça e a internals do Node (`PipeWrap`).
- Correção: injeção de relógio no `FakeProvider` (parâmetro opcional `timers` no construtor, padrão os globais). O check-fakes agora injeta dublês que registram o `clearTimeout` e se o timer disparou; assim a remoção do `clearTimeout` reprova de forma determinística, sem tempo de parede.
- Resultado: original exit=0 (24 `ok`); mutante exit=1 ("abort chama clearTimeout exatamente 1x — 0 clearTimeout(s)").
- Mudança aditiva, sem alteração de comportamento dos fakes.

## 2026-12-29 11:54 — `check:fakes` vs. contagem "vinte e sete" do AGENTS.md
- `check:fakes` foi ligado ao `check:all` (script `check:fakes` no `package.json`), MAS **não** foi somado à contagem "vinte e sete `tudo ok`" do `AGENTS.md`.
- Motivo: a contagem do `AGENTS.md` já estava divergente do `check:all` real (~87 comandos; 72 scripts imprimem "tudo ok") **antes** desta sessão. Ajustar só o número sem reconciliar a lista inteira seria uma edição parcial e enganosa.
- Decisão registrada: a reconciliação completa da lista/contagem do `AGENTS.md` é tarefa de governança a tratar no gate da fase, não silenciosamente na U1.

## 2026-12-29 18:20 — PHASE-01A: mudanças no alvo IN (autorizadas)
- Autorizado pelo responsável ao aprovar a 1A. Backups datados criados:
  - `IN/.harness/context.json.bak-01a-20261229`
  - `IN/.kiro/agents.bak-01a-20261229/`
  - `~/.kiro/settings/mcp.json.bak-01a-20261229`
- `IN/.harness/context.json`: `mcpServers.playwright` fixado em
  `@playwright/mcp@0.0.88` + `tools` (D5/H4: read/interact + deny de
  `browser_run_code_unsafe`/`browser_evaluate`/`browser_file_upload`;
  `browser_navigate` restrito a localhost/127.0.0.1). `mcpTools.e2e` corrigido
  para nomes reais (`playwright.browser_navigate`, `playwright.browser_take_screenshot`).
- `ai ops kiro sync-agents --emit` no IN: os 5 agentes de H10
  (context-gatherer, architecture-reviewer, risk-analyst, adr-reviewer,
  estimation-analyst) agora SEM `shell`; `test-engineer` mantém.
- `~/.kiro/settings/mcp.json`: `@playwright/mcp@0.0.88` (era `@latest`);
  removidos `browser_evaluate` e `browser_run_code` do `autoApprove`.
- `ai ops umbrella check` no IN: ✓ (32 arquivos).
- NÃO aplicado: bloco `security` (commands/credentials/failMode) no context.json
  do IN — depende de decisão conjunta sobre quais variáveis de credencial o IN tem.


