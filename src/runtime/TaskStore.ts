/**
 * PHASE-03 U2 — `TaskStore`: checkpoint do grafo em disco, atômico.
 *
 * Grava `<HARNESS_HOME>/runs/<target>/<trace>/graph.json` (write+fsync+rename,
 * o mesmo padrão do `ExecutionMemory.writeAtomic`). Um processo morto no meio da
 * gravação deixa o grafo legível ANTERIOR (arquivo `.tmp` órfão é ignorado).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { harnessHome } from '../core/AgentEvent.js';
import { TaskGraph, type TaskGraphModel } from './TaskGraph.js';

/** Diretório de um trace: `<HARNESS_HOME>/runs/<target>/<trace>`. */
export function runDir(target: string, trace: string, home = harnessHome()): string {
  const seguro = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_') || 'x';
  return path.join(home, 'runs', seguro(target), seguro(trace));
}

export function graphFile(target: string, trace: string, home = harnessHome()): string {
  return path.join(runDir(target, trace, home), 'graph.json');
}

export class TaskStore {
  constructor(
    private readonly target: string,
    private readonly trace: string,
    private readonly home: string = harnessHome(),
  ) {}

  /** Grava o grafo de forma ATÔMICA (tmp + fsync + rename). */
  save(graph: TaskGraph): string {
    const dir = runDir(this.target, this.trace, this.home);
    fs.mkdirSync(dir, { recursive: true });
    const fp = graphFile(this.target, this.trace, this.home);
    const tmp = `${fp}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    const data = JSON.stringify(graph.toModel(), null, 2);
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, data, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, fp); // atômico no mesmo filesystem
    return fp;
  }

  /** Lê o grafo; `null` se ainda não existe. `.tmp` órfão é ignorado. */
  load(): TaskGraph | null {
    const fp = graphFile(this.target, this.trace, this.home);
    if (!fs.existsSync(fp)) return null;
    try {
      const model = JSON.parse(fs.readFileSync(fp, 'utf8')) as TaskGraphModel;
      return TaskGraph.fromModel(model);
    } catch {
      return null;
    }
  }

  exists(): boolean {
    return fs.existsSync(graphFile(this.target, this.trace, this.home));
  }
}
