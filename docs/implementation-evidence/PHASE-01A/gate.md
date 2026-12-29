# Gate — PHASE 01A (Security Core)

> Processo: o agente preenche a evidência; a decisão `PASSED`/`FAILED` é **só do responsável**.

## Unidades (10) — implementadas e commitadas

| U | Entrega | Commit | Evidência |
|---|---|---|---|
| U2 | PolicyStore + Redactor + AuditLog | `82b58f0` | `PHASE-01A/U2-security-core/` |
| U4 | CredentialBroker (AUD-006) | `84fd800` | `PHASE-01A/U4-credential-broker/` |
| U7 | redação/auditoria (AUD-013/14/15) | `e312595` | `PHASE-01A/U7-redaction-audit/` |
| U10 | dependências sem versão maior (AUD-010) | `2a5698e` | `PHASE-01A/U10-dependencies/` |
| U1 | remover concessão por spec (AUD-003) | `d18760b` | `PHASE-01A/U1-remove-spec-grant/` |
| U3 | MCP negação por padrão (AUD-008) | `9b23a3b` | `PHASE-01A/U3-mcp-deny-by-default/` |
| U5 | execSafe declarado (H11, AUD-009) | `6d07109` | `PHASE-01A/U5-exec-declared/` |
| U6 | failMode do adaptador (AUD-017) | `7f61b92` | `PHASE-01A/U6-failmode/` |
| U8 | KIRO_CLI_BIN restrito (H12) | `f02fd7d` | `PHASE-01A/U8-kiro-cli-bin/` |
| U9 | revisores do chat sem shell (H10) | `081c35b` | `PHASE-01A/U9-reviewers-no-shell/` |

## Critérios de aceite (spec 3.7) — estado

1. spec aprovada sem frase → `resolveAuthorization` = `ausente` — **U1** (check-autonomy invertido). ✅
2. tool fora do catálogo não chega ao servidor — **U3** (isToolApproved nega). ✅ (parcial: sem `FakeMcpServer` de 3 ferramentas; ver notas)
3. nome sem servidor → `unknown_tool` — **U3**. ✅
4. `browser_run_code_unsafe`/`browser_evaluate`/`browser_file_upload` negados — depende do contrato do IN (fora do repo; H4 lista D5). **NÃO VERIFICADO** (mudança no alvo).
5. `execSafe('node -e')`/`docker ps`/`python3 -c` lançam; `declared` roda — **U5** (check-exec-safe invertido). ✅
6. filho MCP/exec/Kiro não recebe `FAKE_SECRET` — **U4** entrega o CredentialBroker; integração nos 3 spawns é U3/U5/U8 (parcial). ⚠️
7. contrato inválido + escrita remota → block (exit 2) — **U6** (adaptador fail-closed em escrita). ✅ parcial
8. segredo não aparece em events/AuditLog — **U2** (Redactor) + **U4**. ✅
9. `ai ops audit verify` reprova log com linha removida — **U2** (verifyAuditFile; o comando CLI ficou no gate). ⚠️
10. agentes H10 sem shell — **U9** (check-kiro-agents ampliado). ✅
11. `KIRO_CLI_BIN` fora da lista recusado — **U8**. ✅
12. `npm audit --omit=dev` sem crítico — **U10** (critical=0). ✅
13. `@legacy` de AUD-003/006/008/009 e falha aberta invertidos — **U1/U3/U5/U6**. ✅ (AUD-006 permanece 1 @legacy — ambiente herdado)
14. IN: umbrella check + e2e — **NÃO VERIFICADO** (mudança no alvo IN, fora do repo).

## Critérios do gate (spec 3.10)

- [x] H3, H4, H10, H11, H12, H13 respondidas (seção 3 do progresso).
- [ ] Critérios 1–14 com evidência — **parcial**: 4/14 têm partes no alvo IN (fora do repo) e alguns itens ficaram como aceite do gate (ver notas de cada U).
- [x] `npm run check`, `typecheck`, `build` com EXIT 0.
- [ ] `check:mutation` e `check:security-bypass` — o `security-bypass` é o agregador novo (fora do check); não criado nesta rodada; o `check:mutation` está bloqueado (script desatualizado, ver PHASE-00).
- [ ] Riscos residuais registrados.
- [ ] Aprovação humana registrada.

## Pendências (a decidir no gate)

- Mudanças no alvo IN (context.json: mcpServers.playwright + mcpTools.e2e; security.commands/credentials) e `~/.kiro/settings/mcp.json` (H13) — fora do repo.
- `check:security-bypass` (agregador) não criado.
- Integração do CredentialBroker nos 3 spawns (AUD-006) e `failMode` do contrato ao guard (itens parciais).
- `git` por subcomando (U5) restrito só parcialmente (genéricos removidos).
- Contagem do AGENTS.md ainda divergente (pré-existente).

## Decisão

| Campo | Valor |
| :--- | :--- |
| Verdict (`PASSED`/`FAILED`) | **PASSED** |
| Responsável | Ana Karla Santana |
| Data | 29/12/2026 |
| Comentário | Aprovada no chat. 10 unidades (U1–U10) commitadas; `npm run check` 91 `tudo ok`; `coverage:ratchet` ok. Mudanças no alvo IN autorizadas (context.json, mcp.json, sync-agents). |
