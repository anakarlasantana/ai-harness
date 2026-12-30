/**
 * PHASE-04 U4 — descritor de concessão para o `ai` dentro do sandbox (D8).
 *
 * O `AgentManager` monta um descritor com profundidade, `maxDepth` e orçamento
 * restantes, assina com HMAC (chave só na memória do processo pai) e entrega ao
 * filho por pipe (nunca em disco gravável pelo filho).
 *
 * - Sem descritor e `HARNESS_SANDBOX=1` → o `ai` roda SEM fan-out, sem
 *   Supervisor e sem `agent.spawn` (falha fechada — ESC-01).
 * - Descritor adulterado (orçamento aumentado) → assinatura inválida → recusa
 *   (ESC-02).
 * - `HARNESS_FANOUT_MAX=99` do agente é ignorado: o limite vem do descritor
 *   (ESC-03).
 *
 * O HMAC é aceitável aqui (diferente da aprovação humana, D2): a chave vive só
 * na memória do pai fora do sandbox e o verificador é o pai.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { randomBytes } from 'node:crypto';

export interface GrantDescriptor {
  v: 1;
  traceId: string;
  agentId: string;
  depth: number;
  maxDepth: number;
  maxAgents: number;
  maxParallel: number;
  budget: { credits?: number; tokens?: number; wallMs?: number };
  expiresAt: string;
}

export interface SignedDescriptor {
  descriptor: GrantDescriptor;
  /** HMAC-SHA256 hex do JSON canônico do descritor. */
  sig: string;
}

/** Chave HMAC efêmera de uma execução (vive só na memória do processo pai). */
export function newGrantKey(): string {
  return randomBytes(32).toString('hex');
}

/** JSON canônico (chaves ordenadas) para assinar o descritor. */
export function canonicalDescriptor(d: GrantDescriptor): string {
  const ordenado = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ordenado);
    if (v && typeof v === 'object') {
      return Object.keys(v as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          acc[k] = ordenado((v as Record<string, unknown>)[k]);
          return acc;
        }, {});
    }
    return v;
  };
  return JSON.stringify(ordenado(d));
}

export function signDescriptor(d: GrantDescriptor, key: string): SignedDescriptor {
  return { descriptor: d, sig: createHmac('sha256', key).update(canonicalDescriptor(d)).digest('hex') };
}

export interface VerifyDescriptorResult {
  ok: boolean;
  reason?: 'signature' | 'expired' | 'depth_exceeded';
}

/** Verifica a assinatura e o prazo do descritor (o pai é o verificador). */
export function verifyDescriptor(signed: SignedDescriptor, key: string, nowMs = Date.now()): VerifyDescriptorResult {
  const esperado = createHmac('sha256', key).update(canonicalDescriptor(signed.descriptor)).digest('hex');
  const a = Buffer.from(signed.sig, 'hex');
  const b = Buffer.from(esperado, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'signature' };
  if (new Date(signed.descriptor.expiresAt).getTime() < nowMs) return { ok: false, reason: 'expired' };
  return { ok: true };
}

/** O `ai` dentro do sandbox pode criar agentes? (falha fechada sem descritor). */
export function canSpawnInSandbox(opts: {
  sandbox: boolean;
  signed?: SignedDescriptor | null;
  key?: string;
  requestedDepth?: number;
}): { allowed: boolean; reason: string } {
  if (!opts.sandbox) return { allowed: true, reason: 'fora do sandbox' };
  if (!opts.signed || !opts.key) return { allowed: false, reason: 'sem descritor de concessão no sandbox (falha fechada)' };
  const v = verifyDescriptor(opts.signed, opts.key);
  if (!v.ok) return { allowed: false, reason: `descritor inválido (${v.reason})` };
  const depth = opts.requestedDepth ?? opts.signed.descriptor.depth + 1;
  if (depth > opts.signed.descriptor.maxDepth) {
    return { allowed: false, reason: `depth ${depth} > maxDepth ${opts.signed.descriptor.maxDepth}` };
  }
  return { allowed: true, reason: 'descritor válido' };
}
