/**
 * PHASE-02 U4 — `ArgValidator`: valida os argumentos da chamada contra o
 * `inputSchema` e as `argRules`. Sem dependência nova: um JSON Schema mínimo
 * próprio (type, required, enum, pattern, maxLength, items, properties).
 *
 * Esquema exótico (oneOf/anyOf/allOf/$ref) NÃO é aceito em silêncio: a
 * validação devolve `unsupported` e o executor recusa com `invalid_args`
 * (registrando o motivo) — melhor negar do que aprovar o que não sabemos ler.
 */
import type { JSONSchema } from '../providers/LLMProvider.js';

export type ArgValidation =
  | { ok: true }
  | { ok: false; error: 'invalid_args'; reason: string };

const UNSUPPORTED_KEYS = ['oneOf', 'anyOf', 'allOf', '$ref', 'if', 'then', 'else', 'not']; 

/** Valida um objeto simples contra um subconjunto de JSON Schema.  */
function validateNode(
  schema: JSONSchema | undefined,
  value: unknown,
  path: string,
): ArgValidation {
  if (!schema || typeof schema !== 'object') return { ok: true };

  for (const k of UNSUPPORTED_KEYS) {
    if (k in (schema as Record<string, unknown>)) {
      return { ok: false, error: 'invalid_args', reason: `schema em ${path || '(raiz)'} usa "${k}" não suportado` };
    }
  }

  const tipo = (schema as { type?: string }).type;
  if (tipo === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'invalid_args', reason: `${path || '(raiz)'} deve ser objeto` };
    }
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, JSONSchema>;
    const required = (schema.required ?? []) as string[];
    for (const req of required) {
      if (!(req in obj)) {
        return { ok: false, error: 'invalid_args', reason: `${path ? `${path}.` : ''}${req} é obrigatório` };
      }
    }
    for (const [k, v] of Object.entries(obj)) {
      const sub = props[k];
      if (!sub) continue; // campos extras não são proibidos pelo JSON Schema mínimo
      const r = validateNode(sub, v, path ? `${path}.${k}` : k);
      if (!r.ok) return r;
    }
    return { ok: true };
  }

  if (tipo === 'array') {
    if (!Array.isArray(value)) return { ok: false, error: 'invalid_args', reason: `${path} deve ser lista` };
    const items = (schema as { items?: JSONSchema }).items;
    if (items) {
      for (let i = 0; i < value.length; i++) {
        const r = validateNode(items, value[i], `${path}[${i}]`);
        if (!r.ok) return r;
      }
    }
    return { ok: true };
  }

  if (tipo === 'string') {
    if (typeof value !== 'string') return { ok: false, error: 'invalid_args', reason: `${path} deve ser texto` };
    const maxLength = (schema as { maxLength?: number }).maxLength;
    if (maxLength !== undefined && value.length > maxLength) {
      return { ok: false, error: 'invalid_args', reason: `${path} excede maxLength (${maxLength})` };
    }
    const pattern = (schema as { pattern?: string }).pattern;
    if (pattern !== undefined) {
      try {
        if (!new RegExp(pattern).test(value)) {
          return { ok: false, error: 'invalid_args', reason: `${path} não casa o pattern` };
        }
      } catch {
        return { ok: false, error: 'invalid_args', reason: `pattern inválido no schema de ${path}` };
      }
    }
    return { ok: true };
  }

  if (tipo === 'number' || tipo === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ok: false, error: 'invalid_args', reason: `${path} deve ser número` };
    }
    if (tipo === 'integer' && !Number.isInteger(value)) {
      return { ok: false, error: 'invalid_args', reason: `${path} deve ser inteiro` };
    }
    return { ok: true };
  }

  if (tipo === 'boolean') {
    return typeof value === 'boolean' ? { ok: true } : { ok: false, error: 'invalid_args', reason: `${path} deve ser booleano` };
  }

  const enumVal = (schema as { enum?: unknown[] }).enum;
  if (enumVal && !enumVal.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
    return { ok: false, error: 'invalid_args', reason: `${path} fora do enum` };
  }

  return { ok: true };
}

export function validateArgs(
  schema: JSONSchema | undefined,
  args: Record<string, unknown>,
  argRules?: Record<string, string>,
): ArgValidation {
  const r = validateNode(schema, args, '');
  if (!r.ok) return r;

  // argRules: nome → regex sobre o valor textual do argumento (D5)
  for (const [nome, regex] of Object.entries(argRules ?? {})) {
    const v = args[nome];
    if (v === undefined) continue;
    if (typeof v !== 'string') {
      return { ok: false, error: 'invalid_args', reason: `argumento "${nome}" deve ser texto para a regra` };
    }
    try {
      if (!new RegExp(regex).test(v)) {
        return { ok: false, error: 'invalid_args', reason: `argumento "${nome}" não passa na regra` };
      }
    } catch {
      return { ok: false, error: 'invalid_args', reason: `regra inválida para "${nome}"` };
    }
  }

  return { ok: true };
}
