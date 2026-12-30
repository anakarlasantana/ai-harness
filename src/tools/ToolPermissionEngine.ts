/**
 * PHASE-02 U3 — `ToolPermissionEngine`: a decisão de permitir/negar uma chamada
 * acontece ANTES de qualquer adaptador tocar o servidor.
 *
 * A ordem (spec 3.4):
 *   1. o efeito da entrada veio do `ToolRegistry` (`effectOf`, D5 8.2);
 *   2. a concessão (`grant`) contém o id? `allow` aceita id exato ou glob (`*`, `srv.*`);
 *   3. `effect = deny` → negado;
 *   4. `effect` fora de `grant.effects` → negado (ferramenta permitida ao alvo,
 *      mas não à etapa — T-11);
 *   5. o efeito exige escopo? (`scopesRequired[effect]`) — sem escopo autorizado
 *      pela frase do usuário (arquivo de autorização) ou registro assinado → negado;
 *   6. `destructive` exige aprovação assinada ESPECÍFICA (T-10) — nunca só a
 *      lista da etapa.
 *
 * Nada aqui toca rede, processo ou disco além de ler o arquivo de autorização.
 */
import { coversScope, readAuthorizationFile, type FileAuthorization } from '../audit/AuthorizationFile.js';
import type { ToolEffect, ToolEntry, ToolGrant } from './types.js';

export interface PermissionDecision {
  allowed: boolean;
  reason: string;
  effect: ToolEffect;
}

export interface PermissionContext {
  /** Diretório de estado do alvo (onde vive `autorizacao`). */
  stateDir?: string;
  /** Autorização já lida (teste/injeção); se ausente, lê do `stateDir`. */
  authorization?: FileAuthorization | null;
  /** Aprovação assinada específica para a ferramenta destrutiva (T-10). */
  signedApproval?: { ok: boolean; reason?: string; toolId?: string } | null;
}

/** Glob simples: `*` qualquer sequência, `?` um caractere. */
export function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  const escaped = pattern
    .split('')
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${escaped}$`).test(value);
}

export class ToolPermissionEngine {
  /** A concessão permite o id (id exato ou glob)? */
  static granted(grant: ToolGrant, id: string): boolean {
    return grant.allow.some((p) => globMatch(p, id));
  }

  decide(entry: ToolEntry, grant: ToolGrant, ctx: PermissionContext = {}): PermissionDecision {
    // 1. o efeito é a decisão do registry (não do chamador)
    const effect = entry.effect;
    if (effect === 'deny') {
      return { allowed: false, reason: `efeito deny para "${entry.id}"`, effect };
    }

    // 2. a concessão contém o id?
    if (!ToolPermissionEngine.granted(grant, entry.id)) {
      return { allowed: false, reason: `"${entry.id}" fora da concessão da etapa`, effect };
    }

    // 3. a etapa permite o efeito?
    if (!grant.effects.includes(effect)) {
      return { allowed: false, reason: `efeito "${effect}" não permitido na etapa`, effect };
    }

    // 4. o efeito exige escopo? (frase do usuário / registro assinado)
    const escopo = grant.scopesRequired[effect] ?? null;
    if (escopo) {
      if (effect === 'destructive' && ctx.signedApproval?.ok === true && ctx.signedApproval.toolId === entry.id) {
        return { allowed: true, reason: 'aprovação assinada específica', effect };
      }
      const auth = ctx.authorization !== undefined ? ctx.authorization : (ctx.stateDir ? readAuthorizationFile(ctx.stateDir) : null);
      if (!coversScope(auth, escopo)) {
        return { allowed: false, reason: `escopo "${escopo}" não autorizado para "${entry.id}"`, effect };
      }
    }

    // 5. destructive nunca passa só pela lista da etapa (T-10)
    if (effect === 'destructive') {
      const ok = ctx.signedApproval?.ok === true && ctx.signedApproval.toolId === entry.id;
      if (!ok) {
        return { allowed: false, reason: `"${entry.id}" é destructive e não tem aprovação assinada específica`, effect };
      }
    }

    return { allowed: true, reason: 'permitido pela concessão da etapa', effect };
  }
}
