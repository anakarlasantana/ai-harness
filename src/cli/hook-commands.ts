import type { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';

import { log } from '../core/logger.js';
import { executarHook } from '../hooks/HarnessHook.js';

/**
 * `ai ops hook <evento>` — o alvo dos hooks de sessão dos provedores de chat.
 *
 * POR QUE existe: cada provedor (Cline, Kiro, Claude) tem o seu formato de
 * hook; todos chamam o adaptador `.harness/hook.mjs`, que executa este comando.
 * Aqui o harness normaliza o evento e age (0 crédito): grava um evento no
 * monitor (`.harness/logs/events.jsonl`), garante o dashboard e imprime contexto
 * curto. Sem `.harness/` no cwd, sai em silêncio (exit 0).
 *
 * NUNCA lança: hook nunca pode quebrar a sessão do chat.
 */
export function registerHookCommands(ops: Command): void {
  ops
    .command('hook <evento>')
    .description(
      'Hook de sessão (chamado pelo adaptador .harness/hook.mjs): normaliza o evento, registra no monitor e garante o dashboard (0 crédito)',
    )
    .option('--cwd <path>', 'diretório do repositório (default: cwd)')
    .option('--provider <nome>', 'provedor declarado pelo adaptador (cline|kiro|claude)')
    .option('--agent <nome>', 'agente nomeado que disparou o hook (provedores com hook por agente)')
    .option('--json', 'saída em JSON')
    .action((evento: string, opts: { cwd?: string; json?: boolean; provider?: string; agent?: string }) => {
      const cwd = opts.cwd ? path.resolve(opts.cwd) : process.cwd();

      let payload: Record<string, unknown> = {};
      try {
        const bruto = fs.readFileSync(0, 'utf8').trim();
        if (bruto) payload = JSON.parse(bruto) as Record<string, unknown>;
      } catch {
        payload = {}; // stdin vazio ou não-JSON: segue com o evento do argumento
      }

      const saida = executarHook({ evento, payload, cwd, ...(opts.provider ? { provedor: opts.provider } : {}), ...(opts.agent ? { agente: opts.agent } : {}) });

      if (opts.json) {
        process.stdout.write(`${JSON.stringify(saida)}\n`);
        return;
      }

      if (saida.skipped) return; // sem .harness/: nada a fazer (silencioso)

      if (saida.stdout) process.stdout.write(`${saida.stdout}\n`);

      // MON-009 CA-6: política de fluxo em `block` recusa a ação ANTES de acontecer.
      // O runtime do chat (Kiro/Claude/Cline) obedece exit 2 e devolve o stderr ao agente.
      if (saida.flowAction === 'block' && saida.flowMessage) {
        process.stderr.write(`${saida.flowMessage}\n`);
        process.exitCode = 2;
        return;
      }
      if (saida.flowAction === 'warn' && saida.flowMessage) {
        process.stderr.write(`${saida.flowMessage}\n`);
      }

      log.debug(`hook ${saida.evento} (${saida.provedor}) → ${saida.eventoGravado ?? 'sem evento'}`);
    });
}
