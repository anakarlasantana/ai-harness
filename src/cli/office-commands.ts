import type { Command } from 'commander';
import http from 'node:http';

import { log } from '../core/logger.js';
import { loadOfficeConfig, DEFAULT_OFFICE_PORT } from '../monitor/OfficeBridge.js';
import {
  evaluateOfficeFidelity,
  officeStateHeader,
  parseOfficeStateFile,
  renderOfficeStateRow,
  type OfficeAgent,
} from '../monitor/OfficeState.js';

/**
 * `ai ops office state` — o que o escritório 3D está mostrando agora (OFF-002 CA-7).
 *
 * Lê `GET /api/state` do `agent-office-3d` (ou um arquivo com o mesmo JSON via
 * `--state <arquivo>`, para teste/offline) e imprime uma linha por agente
 * (`name · role · model · state · tool · task · tools · err`). Sai com **exit 1**
 * quando a fidelidade está quebrada: `role='Claude Code'` num projeto com `.harness`,
 * `errorCount > 0` (o office inventou erro) ou agente sem nome.
 *
 * 0 crédito. Somente leitura.
 */
function fetchOfficeState(port: number, timeoutMs = 800): Promise<OfficeAgent[] | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: OfficeAgent[] | null): void => {
      if (done) return;
      done = true;
      resolve(v);
    };
    try {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/api/state', method: 'GET', agent: false },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            try {
              const raw = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { agents?: OfficeAgent[] };
              // respondeu com JSON válido: `[]` é "sem agentes" (estado limpo), não "sem resposta".
              finish(Array.isArray(raw?.agents) ? raw.agents : []);
            } catch {
              finish(null);
            }
          });
          res.on('error', () => finish(null));
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish(null);
      });
      req.on('error', () => finish(null));
      req.end();
    } catch {
      finish(null);
    }
  });
}

export function registerOfficeCommands(ops: Command): void {
  const office = ops.command('office').description('Escritório 3D (agent-office-3d): estado exibido agora (0 crédito)');

  office
    .command('state')
    .description('Mostra o que o escritório 3D está exibindo por agente e reprova fidelidade quebrada')
    .option('--state <arquivo>', 'lê um JSON de /api/state salvo em arquivo (offline/teste)')
    .option('--project <nome>', 'filtra por projeto (basename do cwd)')
    .option('--json', 'saída em JSON')
    .action(async (opts: { state?: string; project?: string; json?: boolean }) => {
      let agents: OfficeAgent[];
      if (opts.state) {
        agents = parseOfficeStateFile(opts.state);
        if (agents.length === 0) log.warn(`nenhum agente em ${opts.state} (arquivo vazio ou formato inválido)`);
      } else {
        const cfg = loadOfficeConfig();
        const port = cfg?.port ?? DEFAULT_OFFICE_PORT;
        const estado = await fetchOfficeState(port);
        if (estado === null) {
          log.warn(`office sem resposta em 127.0.0.1:${port} (npm run office:start / ai ops dashboard)`);
          agents = [];
        } else {
          agents = estado;
          if (agents.length === 0) log.info(`office respondendo em 127.0.0.1:${port} — 0 agente(s) no escritório agora`);
        }
      }
      if (opts.project) agents = agents.filter((a) => a.projectName === opts.project);

      const fidelidade = evaluateOfficeFidelity(agents);

      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), agents, fidelity: fidelidade }, null, 2)}\n`);
      } else {
        console.log(officeStateHeader());
        for (const a of agents) console.log(renderOfficeStateRow(a));
        if (fidelidade.ok) log.ok(`office fiel (${agents.length} agente(s))`);
        else for (const p of fidelidade.problemas) log.err(p);
      }
      if (!fidelidade.ok) process.exitCode = 1;
    });
}
