/**
 * PHASE-04 U1 — `AgentRegistry`: o registro de `AgentSpec` dos papéis.
 *
 * Gerado a partir dos manifestos `templates/kiro-v5/agents/**` + os campos
 * `agents.*` do contrato do alvo, e equivalente ao `STAGE_CONFIG` atual
 * (caracterização: o mesmo papel/skill/lista de especialistas por etapa).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSpec, Capability, CostTier } from './AgentSpec.js';

interface AgentManifest {
  name?: string;
  description?: string;
  toolsSettings?: { subagent?: { availableAgents?: string[] } };
}

export interface StageSeed {
  persona: string;
  agentPath: string;
  specialists?: string[];
}

export class AgentRegistry {
  private readonly byRole = new Map<string, AgentSpec>();

  register(spec: AgentSpec): void {
    this.byRole.set(spec.role, spec);
  }

  get(role: string): AgentSpec | undefined {
    return this.byRole.get(role);
  }

  all(): AgentSpec[] {
    return [...this.byRole.values()];
  }

  /**
   * Capacidades derivadas do manifesto: `read:repo` sempre; `write:scope` se o
   * papel escreve (não-revisor); `delegate` se o manifesto declara `subagent`;
   * `tool:`/`exec:` vêm do alvo (declaração).
   */
  static capabilitiesFromManifest(manifest: AgentManifest, opts: { writes?: boolean; tools?: Capability[] } = {}): Capability[] {
    const caps: Capability[] = ['read:repo'];
    if (opts.writes === true) caps.push('write:scope');
    const subs = manifest.toolsSettings?.subagent?.availableAgents ?? [];
    if (subs.length > 0) caps.push('delegate');
    for (const t of opts.tools ?? []) caps.push(t);
    return caps;
  }

  /**
   * Constrói o registro a partir das sementes por etapa (o `STAGE_CONFIG` atual).
   * Devolve também o mapa etapa → papel principal (para a caracterização).
   */
  static fromManifests(templatesRoot: string, seeds: Record<string, StageSeed>): { registry: AgentRegistry; primaryByStage: Record<string, string> } {
    const registry = new AgentRegistry();
    const primaryByStage: Record<string, string> = {};
    const lidos = new Set<string>();

    const lerManifest = (agentPath: string): AgentManifest | null => {
      const fp = path.join(templatesRoot, agentPath);
      if (!fs.existsSync(fp)) return null;
      try {
        return JSON.parse(fs.readFileSync(fp, 'utf8')) as AgentManifest;
      } catch {
        return null;
      }
    };

    const add = (agentPath: string, writes: boolean): string | null => {
      const m = lerManifest(agentPath);
      if (!m?.name) return null;
      if (lidos.has(m.name)) return m.name;
      lidos.add(m.name);
      const tier: CostTier = /reviewer|auditor|analyst|estimator/i.test(m.name) ? 'cheap' : 'standard';
      registry.register({
        role: m.name,
        capabilities: AgentRegistry.capabilitiesFromManifest(m, { writes }),
        defaultTier: tier,
        maxIterations: 8,
        outputSchema: 'TaskResult',
        promptPath: agentPath,
      });
      return m.name;
    };

    for (const [stage, seed] of Object.entries(seeds)) {
      const principal = add(seed.agentPath, true);
      if (principal) primaryByStage[stage] = principal;
      for (const esp of seed.specialists ?? []) add(esp, !/reviewer|auditor/i.test(esp));
    }
    return { registry, primaryByStage };
  }
}


/**
 * PHASE-04 U9 — as `tools` do agente de chat saem das CAPACIDADES do papel
 * (D12 chat, parte 2): `read` sempre; `shell` só quando o papel tem `exec:*`;
 * `subagent` só com `delegate`. O manifesto/matriz de capacidades é quem pede.
 */
export function toolsForCapabilities(caps: string[]): string[] {
  const out = ['read'];
  if (caps.some((c) => c.startsWith('exec:'))) out.push('shell');
  if (caps.includes('delegate')) out.push('subagent');
  return out;
}
