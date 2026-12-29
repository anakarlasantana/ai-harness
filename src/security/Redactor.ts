/**
 * Redactor — remove segredos de texto antes de gravar em log/evento/trace
 * (PHASE-01A U2, AUD-015). Determinístico e sem rede/credencial.
 *
 * Padrões cobertos (spec 3.4): `sk-…`, `ghp_…`, `github_pat_…`, JWT, `Bearer …`,
 * `AKIA…`, `xox[abp]-…`, `password=`/`token=` em URL/query. Valores de variáveis
 * marcadas como segredo são redigidos pelo chamador via `redactSecrets`.
 */

const TOKEN = '[A-Za-z0-9._~+/=-]{8,}';

const PADROES: Array<{ name: string; re: RegExp }> = [
  { name: 'sk', re: /\bsk-[A-Za-z0-9_-]{8,}\b/g },
  { name: 'ghp', re: /\bghp_[A-Za-z0-9]{16,}\b/g },
  { name: 'github_pat', re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { name: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}\b/gi },
  { name: 'akia', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'slack', re: /\bxox[abp]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'url_secret', re: /([?&](?:password|token|api_key|apikey|secret|key)=)[^&\s]+/gi },
];

/** Máscara estável por padrão (identificável, sem vazar nada). */
const MASCARA: Record<string, string> = {
  sk: '[REDACTED-sk]',
  ghp: '[REDACTED-ghp]',
  github_pat: '[REDACTED-github_pat]',
  jwt: '[REDACTED-jwt]',
  bearer: '[REDACTED-bearer]',
  akia: '[REDACTED-akia]',
  slack: '[REDACTED-slack]',
  url_secret: '[REDACTED-url]',
};

/** Redige todos os padrões conhecidos num texto. Preserva o texto comum. */
export function redact(text: string): string {
  if (!text) return text;
  let out = text;
  for (const p of PADROES) {
    out = out.replace(p.re, (...args: unknown[]) => {
      // Para url_secret, mantém só a chave (o valor some).
      if (p.name === 'url_secret') {
        const grupos = args.slice(1) as string[];
        return `${grupos[0]}${MASCARA[p.name]}`;
      }
      return MASCARA[p.name] ?? '[REDACTED]';
    });
  }
  return out;
}

/** Redige o VALOR de variáveis marcadas como segredo (nome exato, em texto livre). */
export function redactSecrets(text: string, secretNames: string[]): string {
  if (!text || secretNames.length === 0) return text;
  let out = text;
  for (const nome of secretNames) {
    const re = new RegExp(`(\\b${escapeRegex(nome)}\\s*[=:]\\s*)(["']?)([^'"\\s]+)`, 'gi');
    out = out.replace(re, (_m, prefixo: string, aspas: string) => `${prefixo}${aspas}[REDACTED]${aspas}`);
  }
  return out;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
