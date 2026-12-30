#!/usr/bin/env node
/**
 * check-tool-discovery-ondemand.mjs — PHASE-06 U7 (OPT-01): descoberta sob demanda.
 * Catálogo com 200 ferramentas falsas: o índice (o que o modelo recebe de
 * início) é compacto (sem o schema completo); o esquema completo só entra
 * quando a ferramenta é expandida (após tools.search).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/fakes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ToolRegistry } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolRegistry.js'));
const { ToolPermissionEngine } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolPermissionEngine.js'));
const { ToolExecutor } = await import(path.join(RAIZ, 'dist', 'tools', 'ToolExecutor.js'));

const c = checker('check-tool-discovery-ondemand');

const reg = new ToolRegistry();
for (let i = 0; i < 200; i++) {
  reg.register({
    id: `srv.get_tool_${i}`, source: 'mcp', origin: { server: 'srv' },
    description: `ferramenta numero ${i}`,
    schema: { type: 'object', properties: { campo: { type: 'string', description: 'um campo longo de descricao '.repeat(20) } }, required: ['campo'] },
  });
}
const exec = new ToolExecutor({ registry: reg, permission: new ToolPermissionEngine() });
const grant = { allow: ['srv.*'], effects: ['read'], scopesRequired: {} };

const index = exec.indexFor(grant);
const catalog = exec.catalogFor(grant);

// o índice tem as 200, compacto (sem o schema)
c.ok('OPT-01: índice tem as 200 ferramentas', index.length === 200);
c.ok('OPT-01: o índice é compacto (sem inputSchema)', index.every((e) => !('inputSchema' in e) && e.description.length <= 120));
const tamanhoIndice = JSON.stringify(index).length;
const tamanhoCatalogo = JSON.stringify(catalog).length;
c.ok('OPT-01: índice bem menor que o catálogo completo', tamanhoIndice < tamanhoCatalogo / 3, `indice=${tamanhoIndice} catalogo=${tamanhoCatalogo}`);

// o esquema completo só entra quando expandido (após tools.search)
const full = exec.expand('srv.get_tool_7');
c.ok('OPT-01: expand traz o esquema completo de 1 ferramenta', full !== undefined && full.inputSchema?.properties?.campo !== undefined);
c.ok('OPT-01: expand de id sem servidor também resolve', exec.expand('get_tool_7') !== undefined);
c.ok('expand de ferramenta inexistente → undefined', exec.expand('nao.existe') === undefined);

c.end();
