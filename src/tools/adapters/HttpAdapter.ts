/**
 * PHASE-02 U5 — `HttpAdapter`: chamada HTTP declarada pelo alvo (host e método
 * declarados no contrato; T-19: host não declarado → `denied`). Usa `fetch` com
 * `CredentialBroker` (o header vem do segredo declarado, nunca do modelo).
 */
import { envFor, type Consumer } from '../../security/CredentialBroker.js';
import type { SecurityPolicy } from '../../security/PolicyStore.js';

export interface HttpTarget {
  method: string;
  host: string;
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface HttpCallResult {
  ok: boolean;
  status: number;
  body: string;
}

export class HttpAdapter {
  /** Host declarado? Se não, recusa (T-19). */
  static allowed(target: HttpTarget | undefined, host: string): boolean {
    return !!target && target.host === host;
  }

  async call(
    target: HttpTarget,
    args: Record<string, unknown>,
    policy: SecurityPolicy,
  ): Promise<HttpCallResult> {
    const consumer: Consumer = { kind: 'exec', name: target.host };
    const env = envFor(policy, consumer);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(target.headers ?? {}),
    };
    for (const [k, v] of Object.entries(env)) {
      if (k.startsWith('HTTP_HEADER_')) headers[k.slice('HTTP_HEADER_'.length).toLowerCase()] = v;
    }
    const res = await fetch(target.url, {
      method: target.method,
      headers,
      body: target.method === 'GET' ? undefined : JSON.stringify(args),
      signal: AbortSignal.timeout(target.timeoutMs ?? 30_000),
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  }
}
