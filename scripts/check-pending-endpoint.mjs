#!/usr/bin/env node
/**
 * check-pending-endpoint.mjs — PHASE-01B U7 (DSH-01/02): GET /api/pending é
 * somente leitura (200); POST/PUT/DELETE → 405. Mostra a pendência (spec não aprovada).
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { startDashboard } = await import(path.join(RAIZ, 'dist', 'cli', 'dashboard-server.js'));

const c = checker('check-pending-endpoint');
const cwd = mkdtempSync(path.join(tmpdir(), 'harness-pend-'));
mkdirSync(path.join(cwd, '.harness'), { recursive: true });
writeFileSync(path.join(cwd, '.harness', 'context.json'), JSON.stringify({ workspaceRoot: cwd }));
// spec pendente (estado skeleton) para aparecer na fila
mkdirSync(path.join(cwd, 'spec', 'P1-x'), { recursive: true });
writeFileSync(path.join(cwd, 'spec', 'P1-x', 'requisito.md'), '---\nid: P1\nestado: skeleton\n---\n\n## Critérios de aceite\n\n- **CA-1** — x\n  prova: `unit:x`\n');
const server = await startDashboard({ cwd, port: 0, host: '127.0.0.1', noOfficeRedirect: true });
const base = `http://127.0.0.1:${server.address().port}`;
const rGet = await fetch(`${base}/api/pending`);
const j = await rGet.json();
c.ok('DSH-02: GET /api/pending 200 e lista a pendência P1', rGet.status === 200 && (j.aprovacoesPendentes || []).some((p) => p.id === 'P1'), JSON.stringify(j).slice(0, 120));
const rPost = await fetch(`${base}/api/pending`, { method: 'POST', body: '{}' });
c.ok('DSH-01: POST /api/pending → 405 (somente leitura)', rPost.status === 405, String(rPost.status));
server.close();
rmSync(cwd, { recursive: true, force: true });
c.end();
