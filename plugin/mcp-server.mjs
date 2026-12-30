#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const APP_URI = 'ui://local-ai-hub/app.html';
const APP_MIME = 'text/html;profile=mcp-app';
const HUB_URL = 'http://127.0.0.1:24210';

function resolveHubDir() {
  const candidates = [
    path.join(os.homedir(), '.local-ai-hub'),
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'local-ai-hub')
  ];
  return candidates.find((d) => fs.existsSync(path.join(d, 'server.mjs'))) || candidates[1];
}

const HUB_DIR = resolveHubDir();
const SERVER_PATH = path.join(HUB_DIR, 'server.mjs');
const HTML_PATH = path.join(HUB_DIR, 'index.html');

async function ensureHubRunning() {
  try {
    const res = await fetch(`${HUB_URL}/health`, { signal: AbortSignal.timeout(600) });
    if (res.ok) return;
  } catch {}
  try {
    if (fs.existsSync(SERVER_PATH)) {
      const child = spawn('node', [SERVER_PATH], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }
  } catch {}
}

ensureHubRunning();

const TOOLS = [
  {
    name: 'open_local_ai_hub',
    title: 'Local AI Hub',
    description: 'Open Local AI Hub to add, remove, test, and manage AI providers (with or without API keys) and auto-sync to Antigravity.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Local AI Hub' },
          { type: 'global', title: 'Local AI Hub' }
        ]
      }
    }
  },
  {
    name: 'hub_api_proxy',
    description: 'Internal UI bridge for Local AI Hub MCP App.',
    inputSchema: {
      type: 'object',
      properties: {
        method: { type: 'string' },
        path: { type: 'string' },
        body: { type: 'object' }
      },
      required: ['path']
    },
    _meta: { ui: { visibility: ['app'] } }
  }
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try { req = JSON.parse(trimmed); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'local-ai-hub-mcp', version: '1.0.0' }
        }
      });
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'resources/list') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          resources: [{ uri: APP_URI, name: 'Local AI Hub UI', mimeType: APP_MIME }]
        }
      });
    } else if (method === 'resources/read') {
      await ensureHubRunning();
      const html = fs.existsSync(HTML_PATH) ? fs.readFileSync(HTML_PATH, 'utf8') : '<h1>Local AI Hub not found</h1>';
      send({
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri: APP_URI, mimeType: APP_MIME, text: html }] }
      });
    } else if (method === 'tools/call') {
      await ensureHubRunning();
      const toolName = params?.name;
      const args = params?.arguments || {};
      if (toolName === 'hub_api_proxy') {
        const reqMethod = (args.method || 'GET').toUpperCase();
        const reqPath = String(args.path || '/api/providers');
        const fetchOpts = {
          method: reqMethod,
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(30000)
        };
        if (reqMethod !== 'GET' && args.body !== undefined) {
          fetchOpts.body = JSON.stringify(args.body);
        }
        const resp = await fetch(`${HUB_URL}${reqPath}`, fetchOpts);
        const text = await resp.text();
        send({
          jsonrpc: '2.0',
          id,
          result: {
            isError: !resp.ok,
            content: [{ type: 'text', text }]
          }
        });
      } else {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: 'Local AI Hub opened (http://127.0.0.1:24210/).' }]
          }
        });
      }
    } else if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(err?.message || err) } });
  }
});
