import type { Command } from 'commander';
import { log } from '../core/logger.js';
import { probe, runSandbox } from '../security/ExecutionSandbox.js';

/**
 * `ai ops chat-sandbox [--provider kiro|cline] [-- <args do provedor>]` — lançador
 * do chat do provedor dentro do perfil `agent-cli` (bwrap) (PHASE-01B U7, D7).
 * Falha fechada se o bwrap não subir. Define `HARNESS_SANDBOX=1`.
 */
export function registerChatSandboxCommands(ops: Command): void {
  ops
    .command('chat-sandbox [args...]')
    .description('Lança o provedor do chat dentro do sandbox (perfil agent-cli); falha fechada sem bwrap')
    .option('--provider <nome>', 'provedor: kiro (default) | cline')
    .action((args: string[], opts: { provider?: string }) => {
      const probeR = probe();
      if (!probeR.ok) {
        log.err(`sandbox indisponível: ${probeR.reason ?? 'bwrap não subiu'} — chat-sandbox falha fechado.`);
        process.exitCode = 1;
        return;
      }
      const provider = (opts.provider ?? 'kiro').toLowerCase();
      const bin = provider === 'cline' ? 'cline' : 'kiro-cli';
      // o perfil agent-cli recebe o workspace do alvo gravável; HARNESS_SANDBOX=1
      const spec = {
        profile: 'agent-cli' as const,
        argv: [bin, ...(args ?? [])],
        cwd: process.cwd(),
        writable: [process.cwd()],
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/tmp/sandbox-home', HARNESS_SANDBOX: '1' },
      };
      try {
        const child = runSandbox(spec);
        child.on('exit', (code) => {
          process.exitCode = code ?? 0;
        });
      } catch (e) {
        log.err(`falha ao lançar: ${(e as Error).message}`);
        process.exitCode = 1;
      }
    });
}
