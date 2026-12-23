import fs from 'node:fs';
import path from 'node:path';
import { harnessSpecDir } from './SpecPaths.js';

/**
 * Autonomy — o harness decide sozinho (sem pausa humana) quando o alvo autoriza.
 *
 * DEFEITO QUE ORIGINOU: o fluxo parava em `ai spec approve` / `ai plan approve`
 * (TTY humano) e em `--authorized` (TTY humano) — o agente não conseguia levar
 * a demanda do card ao PR sem alguém digitando. A regra do gate é boa para uma
 * spec de arquitetura; para o fluxo automático ela precisa ser **opt-in do alvo**.
 *
 * Regra (AUD-008): o alvo declara `autonomy.enabled: true` em `.harness/context.json`.
 * Só então `--auto` funciona (o gate de máquina vira a decisão: DoR/plano verde →
 * `aprovado_origem: 'auto'`). Sem a declaração, continua exigindo humano no TTY —
 * o gate não some, fica **explícito** quem autorizou.
 */

export interface AutonomyConfig {
  enabled?: boolean;
  /** escopos liberados para o flywheel automático (default: nenhum). */
  scopes?: string[];
}

/**
 * A spec já está aprovada (por humano ou por `--auto`)?
 *
 * REGRA DO PEDIDO (16/12/2026): "eu aprovo a spec; depois de aprovada, pode
 * implementar em auto sem precisar aprovação nenhuma do humano". Ou seja, a
 * aprovação da **spec** é o único gate humano: enquanto ela não está `aprovado`,
 * o downstream pede humano; depois que está, plano/código/autenticação seguem
 * em auto.
 */
export function specApproved(cwd: string, specId?: string): boolean {
  const dir = harnessSpecDir(cwd);
  try {
    if (!fs.existsSync(dir)) return false;
    const pastas = fs
      .readdirSync(dir)
      .filter((n) => fs.existsSync(path.join(dir, n, 'requisito.md')));
    const alvo = specId ? pastas.find((n) => n === specId || n.startsWith(`${specId}-`)) : pastas[0];
    if (!alvo) return false;
    const texto = fs.readFileSync(path.join(dir, alvo, 'requisito.md'), 'utf8');
    const m = /^estado:\s*(\S+)/m.exec(texto.replace(/^---\n([\s\S]*?)\n---/, '$1'));
    return m?.[1] === 'aprovado';
  } catch {
    return false;
  }
}

/**
 * `--auto` é permitido quando o alvo declarou `autonomy.enabled: true` OU quando
 * a spec (a do `specId`, ou a única do alvo) já foi aprovada — porque a
 * aprovação da spec é o gate humano e o que vem depois é automático.
 */
export function autoAllowedBySpec(cwd: string, specId?: string): boolean {
  return loadAutonomy(cwd).enabled === true || specApproved(cwd, specId);
}

export function loadAutonomy(cwd: string): AutonomyConfig {
  const arquivo = path.join(cwd, '.harness', 'context.json');
  try {
    if (!fs.existsSync(arquivo)) return {};
    const bruto = fs
      .readFileSync(arquivo, 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const cfg = JSON.parse(bruto) as { autonomy?: AutonomyConfig };
    return cfg.autonomy ?? {};
  } catch {
    return {};
  }
}

/** `--auto` vale quando o alvo declarou `autonomy.enabled: true` OU a spec já está aprovada. */
export function autoAllowed(
  cwd: string,
  flag: boolean | undefined,
  specId?: string,
  /** a própria spec do gate NÃO pode se auto-liberar (senão qualquer spec aprovada abre a porta). */
  opts: { allowSpecApproved?: boolean } = {},
): { ok: boolean; motivo?: string } {
  if (!flag) return { ok: false, motivo: 'sem --auto' };
  if (loadAutonomy(cwd).enabled === true) return { ok: true };
  // Sem `specId` concreto, só `autonomy.enabled` libera: não dá para deduzir
  // «esta spec está aprovada» a partir de outra spec do alvo.
  if (specId && opts.allowSpecApproved !== false && specApproved(cwd, specId)) return { ok: true };
  return {
    ok: false,
    motivo:
      'autonomia não autorizada: aprove a spec (gate humano) ou declare `.harness/context.json → autonomy.enabled: true`',
  };
}
