import type { Command } from 'commander';
import os from 'node:os';
import { log } from '../core/logger.js';
import * as ApprovalService from '../security/ApprovalService.js';

/**
 * `ai ops approval init|grant|revoke|list` — aprovação não forjável (Ed25519)
 * (PHASE-01B U5, D2). `init` cria a chave; `grant` assina um escopo/payload;
 * `revoke` revoga um nonce; `list` mostra os registros do alvo.
 */
export function registerApprovalCommands(ops: Command): void {
  const approval = ops.command('approval').description('Aprovação assinada (Ed25519): init/grant/revoke/list');

  approval
    .command('init')
    .description('Gera a chave de aprovação (Ed25519) e o allowed_signers')
    .option('--principal <nome>', 'identidade em allowed_signers')
    .action((opts: { principal?: string }) => {
      const r = ApprovalService.initKeys(opts.principal);
      if (r.ok) log.ok('chave de aprovação iniciada (allowed_signers atualizado)');
      else {
        log.err(`falha: ${r.reason}`);
        process.exitCode = 1;
      }
    });

  approval
    .command('grant')
    .description('Assina um registro de aprovação (spec/plan/scope)')
    .requiredOption('--kind <kind>', 'spec | plan | scope')
    .requiredOption('--id <id>', 'identificador da spec/plano/escopo')
    .requiredOption('--sha <sha>', 'criteriaSha (os critérios aprovados)')
    .option('--scopes <lista>', 'escopos separados por vírgula (para kind=scope)', '') 
    .option('--principal <nome>', 'principal em allowed_signers')
    .action((opts: { kind: string; id: string; sha: string; scopes?: string; principal?: string }) => {
      const cwd = process.cwd();
      const by = opts.principal ?? os.userInfo().username;
      const payload = ApprovalService.buildPayload({
        target: ApprovalService.targetHash(cwd),
        kind: opts.kind as 'spec' | 'plan' | 'scope',
        id: opts.id,
        criteriaSha: opts.sha,
        planSha: null,
        scopes: (opts.scopes ?? '').split(',').map((s) => s.trim()).filter(Boolean),
        by,
        oneShot: false,
      });
      const r = ApprovalService.sign(payload);
      if (r.ok) log.ok(`aprovado ${opts.kind} ${opts.id} (nonce ${r.nonce})`);
      else {
        log.err(`falha: ${r.reason}`);
        process.exitCode = 1;
      }
    });

  approval
    .command('revoke')
    .description('Revoga um registro pelo nonce')
    .requiredOption('--nonce <nonce>', 'nonce do registro')
    .action((opts: { nonce: string }) => {
      ApprovalService.revoke(process.cwd(), opts.nonce);
      log.ok(`nonce ${opts.nonce} revogado`);
    });

  approval
    .command('list')
    .description('Lista os registros de aprovação do alvo')
    .action(() => {
      const itens = ApprovalService.list(process.cwd());
      if (itens.length === 0) {
        log.info('nenhum registro de aprovação');
        return;
      }
      for (const p of itens) log.info(`${p.kind} ${p.id} · nonce ${p.nonce} · expires ${p.expiresAt}`);
    });
}
