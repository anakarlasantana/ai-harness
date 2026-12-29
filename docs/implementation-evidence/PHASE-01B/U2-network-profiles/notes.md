# U2 (PHASE-01B) — notas

## Verificado
- `mcp-net`: `--share-net`; env só do broker (clearenv + setenv); $HOME tmpfs vazio.
- T-SBX-06: mcp-net ALCANÇA 127.0.0.1 (risco de H2 provado, não fechado — o teste
  prova o risco, conforme spec).
- T-SBX-02b: exec (sem rede) NÃO alcança 127.0.0.1.
- Correção: `--tmpfs` do HOME usa `spec.env.HOME` (tmpfs no HOME do sandbox).

## NÃO VERIFICADO
- T-SBX-03 (`agent-cli` com kiro-cli real — SSO no bwrap, HIPÓTESE) e T-SBX-04
  (pids netos) não foram feitos nesta unidade.
- Perfil `agent-cli` só existe no builder (os argumentos `--share-net` + mounts);
  a integração do KiroProvider é a U4.
- O `fetch` (undici) dentro do mcp-net ficou pendurado no teste; usei
  `net.connect` (conexão TCP direta) para provar o risco — mesma semântica.
