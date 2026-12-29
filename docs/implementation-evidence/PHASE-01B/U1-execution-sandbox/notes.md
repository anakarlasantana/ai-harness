# U1 (PHASE-01B) — notas

## Verificado (bwrap 0.9.0, userns habilitado)
- `probe()` ok nesta máquina.
- T-SBX-01: não lê `$HOME/.ssh/id_fake` (tmpfs vazio); `touch /usr` bloqueado;
  `touch` fora da worktree bloqueado; comando na worktree roda.
- T-SBX-05: sem `/sys`; `/proc` próprio (pid 1 não é o do host).
- `buildBwrapArgs`: `--unshare-all`, `--die-with-parent`.

## NÃO VERIFICADO
- `runSandbox`/integração nos spawns (execSafe/McpClient) é a U3 (perfis com rede
  são a U2). Aqui só o componente + probe.
- `doctor` mostra o probe como aviso se falhar (não testado com bwrap ausente;
  o teste T-SBX-00 do PATH alterado fica para a U3).
- prlimit (limites) não implementado nesta unidade (campo `limits` declarado,
  sem efeito ainda).
