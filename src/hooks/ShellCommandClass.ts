import { splitShellCommands, splitShellText } from './SessionDemand.js';

/**
 * ShellCommandClass — o que um comando `shell` FEZ, sem gravar o texto (MON-009 CA-3).
 *
 * POR QUE existe: em 23/12/2026, 237 comandos shell viraram TODOS `testing`
 * (`faseDaFerramenta` olha só o nome da ferramenta). Medido no `.jsonl` da
 * sessão: 146 leitura, 46 teste/lint, 38 escrita e 7 outro. O monitor mostrava
 * "testing" para sessão que só lia o repositório.
 *
 * Classe por EFEITO, da mais forte para a mais fraca quando o comando é
 * composto: escrita > teste > leitura > outro. Os padrões de teste e os
 * caminhos que são "produto" vêm do contrato do alvo (`flow.*`), não daqui.
 */

/** O que o comando fez. `outro` = não classificável (inclusive comando vazio). */
export type ShellClass = 'reading' | 'writing' | 'testing' | 'other';

/** Política do alvo para classificar comando (vem de `flow.shell` no contrato). */
export interface ShellClassPolicy {
  /** Regex de comando que roda teste/lint/typecheck (ex.: `vitest|jest|lint|tsc`). */
  test?: string[];
}

const RE_ESCRITA = /(^|\s)(sed\s+-i|tee\s|mv\s|cp\s|rm\s|chmod\s|chown\s|mkdir\s|touch\s)|(\s>\s|\s>>\s)|-i\s+-e|python[0-9.]*\s+-|\bnode\s+-e\b|\bnpx\s/;
const RE_LEITURA = /^(cat|head|tail|less|more|grep|rg|ls|find|stat|file|wc|sed\s+-n|awk|git\s+(status|diff|log|show|branch|blame|ls-files|rev-parse)|pwd|tree|du|df|which|type)\b/;
const RE_TESTE = /(^|\s)(npm\s+(run\s+)?(test|check|lint)|npm\s+run\s+check:|npx\s+(vitest|jest|playwright|tsc|eslint)|vitest|jest|pytest|go\s+test|cargo\s+test|make\s+(test|check|ready|e2e)|node\s+--test|playwright|cypress|mvn\s+test|gradle\s+test)\b/;

/** Compila a política; regex inválida lança (erro apontado no contrato). */
function compilar(policy: ShellClassPolicy): { test: RegExp[] } {
  return { test: (policy.test ?? []).map((p) => new RegExp(p)) };
}

function forte(a: ShellClass, b: ShellClass): ShellClass {
  const peso: Record<ShellClass, number> = { other: 0, reading: 1, testing: 2, writing: 3 };
  return peso[a] >= peso[b] ? a : b;
}

/** Classe de UM comando simples (texto e tokens da mesma parte). */
function classeDe(texto: string, tokens: string[], re: ReturnType<typeof compilar>): ShellClass {
  if (tokens.length === 0) return 'other';
  // remove prefixos A=B e wrappers (sudo, env, timeout, npx, xargs)
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!)) i++;
  while (i < tokens.length && /^(sudo|env|timeout|time|nice)$/.test(tokens[i]!)) i++;
  const cmd = tokens.slice(i);
  if (cmd.length === 0) return 'other';
  const comando = cmd.join(' ');
  if (re.test.some((x) => x.test(comando)) || RE_TESTE.test(comando)) return 'testing';
  // escrita: redirecionamento no TEXTO (`echo x > f`) ou ferramenta que grava
  if (/(^|[^0-9])>{1,2}(?!&)/.test(texto) || RE_ESCRITA.test(comando)) return 'writing';
  if (RE_LEITURA.test(cmd[0]!) || cmd[0] === 'git') return 'reading';
  return 'other';
}

/**
 * Classe de um texto de comando (composto): o de MAIOR efeito entre as partes.
 * Vazio → `other`. Os padrões de teste e de caminho são do alvo (policy).
 */
export function classifyShellCommand(command: string, policy: ShellClassPolicy = {}): ShellClass {
  if (!command || !command.trim()) return 'other';
  const re = compilar(policy);
  const textos = splitShellText(command);
  const tok = splitShellCommands(command);
  let out: ShellClass = 'other';
  for (let i = 0; i < textos.length; i++) {
    const partes = tok[i] ?? [];
    const t = textos[i]!;
    out = forte(out, classeDe(t, partes, re));
  }
  return out;
}

/** Para o teste: regexes fixas do classificador. */
export const SHELL_CLASS_PATTERNS = { escrita: RE_ESCRITA, leitura: RE_LEITURA, teste: RE_TESTE };
