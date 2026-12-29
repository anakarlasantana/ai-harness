import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * ApprovalService — aprovacao nao forjavel por registro assinado com Ed25519
 * via `ssh-keygen -Y` (PHASE-01B U5, AUD-001/002, D2).
 */

export type ApprovalKind = 'spec' | 'plan' | 'scope';

export interface ApprovalPayload {
  v: 1;
  target: string;
  kind: ApprovalKind;
  id: string;
  criteriaSha: string;
  planSha: string | null;
  scopes: string[];
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  by: string;
  oneShot: boolean;
}

export interface VerifyResult {
  ok: boolean;
  reason?: string;
}

function home(): string {
  const env = process.env.HARNESS_HOME?.trim();
  if (env) return path.resolve(env);
  return path.join(os.homedir(), '.harness');
}

/** Hash do realpath da raiz do alvo (o `target` do payload). */
export function targetHash(cwd: string): string {
  let real = cwd;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    real = path.resolve(cwd);
  }
  return createHash('sha256').update(real).digest('hex');
}

/** JSON canonico (chaves ordenadas) para assinar/verificar deterministicamente. */
export function canonical(payload: ApprovalPayload): string {
  const ordem: (keyof ApprovalPayload)[] = ['v', 'target', 'kind', 'id', 'criteriaSha', 'planSha', 'scopes', 'nonce', 'issuedAt', 'expiresAt', 'by', 'oneShot'];
  const obj: Record<string, unknown> = {};
  for (const k of ordem) obj[k] = payload[k];
  return JSON.stringify(obj);
}

function keysDir(): string {
  return path.join(home(), 'keys');
}
function allowedSignersPath(): string {
  return path.join(home(), 'allowed_signers');
}
function approvalsDir(cwd: string): string {
  return path.join(home(), 'approvals', targetHash(cwd));
}

/** `ai ops approval init`: gera a chave Ed25519 e o allowed_signers. */
export function initKeys(principal = os.userInfo().username): { ok: boolean; reason?: string } {
  try {
    fs.mkdirSync(keysDir(), { recursive: true });
    const keyPath = path.join(keysDir(), 'approver');
    if (!fs.existsSync(keyPath)) {
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyPath, '-C', principal], { stdio: 'ignore' });
    }
    const pub = fs.readFileSync(`${keyPath}.pub`, 'utf8').trim();
    fs.writeFileSync(allowedSignersPath(), `${principal} ${pub}\n`, 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/** Assina um payload. RECUSA dentro do sandbox (HARNESS_SANDBOX=1). */
export function sign(payload: ApprovalPayload): { ok: boolean; nonce?: string; file?: string; reason?: string } {
  if (process.env.HARNESS_SANDBOX === '1') return { ok: false, reason: 'assinatura recusada dentro do sandbox (HARNESS_SANDBOX=1)' };
  const keyPath = path.join(keysDir(), 'approver');
  if (!fs.existsSync(keyPath)) return { ok: false, reason: 'sem chave de aprovacao (rode ai ops approval init)' };
  try {
    const json = canonical(payload);
    const dir = path.join(home(), 'approvals', payload.target);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `${payload.kind}-${payload.id}-${payload.nonce}`);
    fs.writeFileSync(`${base}.json`, json + '\n', 'utf8');
    const payloadPath = `${base}.payload`;
    fs.writeFileSync(payloadPath, json, 'utf8');
    execFileSync('ssh-keygen', ['-Y', 'sign', '-n', 'harness-approval', '-f', keyPath, payloadPath], { stdio: 'ignore' });
    if (fs.existsSync(`${payloadPath}.sig`)) fs.renameSync(`${payloadPath}.sig`, `${base}.sig`);
    fs.rmSync(payloadPath, { force: true });
    return { ok: true, nonce: payload.nonce, file: `${base}.json` };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/** Gera os campos volatéis de um payload (nonce/issuedAt/expiresAt). */
export function buildPayload(input: Omit<ApprovalPayload, 'v' | 'nonce' | 'issuedAt' | 'expiresAt'> & { ttlMs?: number; now?: Date; nonce?: string }): ApprovalPayload {
  const now = input.now ?? new Date();
  const ttl = input.ttlMs ?? 1000 * 60 * 60 * 24 * 30;
  return {
    v: 1,
    target: input.target,
    kind: input.kind,
    id: input.id,
    criteriaSha: input.criteriaSha,
    planSha: input.planSha,
    scopes: input.scopes,
    nonce: input.nonce ?? randomBytes(16).toString('hex'),
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
    by: input.by,
    oneShot: input.oneShot,
  };
}

/** Verifica um registro assinado na pasta do alvo. */
export function verify(cwd: string, kind: ApprovalKind, id: string, criteriaSha: string, planSha: string | null = null): VerifyResult {
  const dir = approvalsDir(cwd);
  if (!fs.existsSync(dir)) return { ok: false, reason: 'sem registro de aprovacao assinado' };
  const arquivos = fs.readdirSync(dir).filter((f) => f.startsWith(`${kind}-${id}-`) && f.endsWith('.json'));
  if (arquivos.length === 0) return { ok: false, reason: `sem registro assinado para ${kind} ${id}` };
  const revoked = path.join(dir, 'revoked.json');
  let revogados: string[] = [];
  try {
    if (fs.existsSync(revoked)) revogados = (JSON.parse(fs.readFileSync(revoked, 'utf8')) as { nonces?: string[] }).nonces ?? [];
  } catch {
    revogados = [];
  }

  for (const f of arquivos) {
    const base = f.replace(/\.json$/, '');
    try {
      const payload = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ApprovalPayload;
      if (payload.kind !== kind || payload.id !== id) continue;
      if (payload.criteriaSha !== criteriaSha) continue;
      if (planSha !== null && payload.planSha !== planSha) continue;
      if (revogados.includes(payload.nonce)) continue;
      if (Date.parse(payload.expiresAt) < Date.now()) continue;
      const sig = path.join(dir, `${base}.sig`);
      if (!fs.existsSync(sig)) continue;
      execFileSync('ssh-keygen', ['-Y', 'verify', '-n', 'harness-approval', '-f', allowedSignersPath(), '-I', payload.by, '-s', sig], {
        input: canonical(payload),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return { ok: true };
    } catch {
      continue;
    }
  }
  return { ok: false, reason: 'nenhum registro valido (assinatura/validade/revogacao/sha)' };
}

/** Revoga um nonce (grava em revoked.json). */
export function revoke(cwd: string, nonce: string): void {
  const dir = approvalsDir(cwd);
  fs.mkdirSync(dir, { recursive: true });
  const revoked = path.join(dir, 'revoked.json');
  let nonces: string[] = [];
  try {
    nonces = (JSON.parse(fs.readFileSync(revoked, 'utf8')) as { nonces?: string[] }).nonces ?? [];
  } catch {
    nonces = [];
  }
  if (!nonces.includes(nonce)) nonces.push(nonce);
  fs.writeFileSync(revoked, JSON.stringify({ nonces }, null, 2), 'utf8');
}

/** Lista os registros de aprovacao do alvo (pasta do target). */
export function list(cwd: string): ApprovalPayload[] {
  const dir = approvalsDir(cwd);
  if (!fs.existsSync(dir)) return [];
  const out: ApprovalPayload[] = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'revoked.json') continue;
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ApprovalPayload);
    } catch {
      continue;
    }
  }
  return out;
}
