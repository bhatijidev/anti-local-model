import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.HUB_PORT || 24210);
const HOST = '127.0.0.1';
const PROVIDERS_FILE = path.join(__dirname, 'providers.json');
const INDEX_FILE = path.join(__dirname, 'index.html');

const DEFAULT_PROVIDERS = [
  {
    id: 'ollama',
    name: 'Local Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    enabled: true,
    models: []
  }
];

function loadProviders() {
  try {
    if (!fs.existsSync(PROVIDERS_FILE)) {
      fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(DEFAULT_PROVIDERS, null, 2), 'utf8');
      return structuredClone(DEFAULT_PROVIDERS);
    }
    const raw = fs.readFileSync(PROVIDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveProviders(providers) {
  fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(providers, null, 2), 'utf8');
}

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function isNonChatModel(id) {
  const lower = String(id || '').toLowerCase();
  return (
    lower.includes('embed') ||
    lower.includes('tts') ||
    lower.includes('whisper') ||
    lower.includes('dall-e') ||
    lower.includes('moderation') ||
    lower.includes('rerank') ||
    lower.includes('moondream') ||
    lower.includes('nvclip') ||
    lower.includes('detector') ||
    lower.includes('nemoguard') ||
    lower.includes('safety-guard') ||
    lower.includes('-pii')
  );
}

function sanitizeProviderForClient(p) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    hasApiKey: Boolean(p.apiKey && p.apiKey.trim()),
    enabled: p.enabled !== false,
    isFree: Boolean(p.isFree),
    models: Array.isArray(p.models) ? p.models : []
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS'
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  return JSON.parse(text);
}

function requestUpstream(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(
      u,
      {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        family: 4,
        timeout: opts.timeoutMs || 60000
      },
      (resp) => resolve(resp)
    );
    req.on('timeout', () => {
      req.destroy(new Error('Upstream request timed out'));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function probeChatModel(provider, modelId) {
  const baseUrl = normalizeBaseUrl(provider.baseUrl);
  const body = JSON.stringify({
    model: modelId,
    messages: [{ role: 'user', content: 'OK' }],
    max_tokens: 8,
    stream: false
  });
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${provider.apiKey.trim()}`;
  }
  try {
    const resp = await requestUpstream(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body,
      timeoutMs: 7000
    });
    resp.resume();
    return resp.statusCode >= 200 && resp.statusCode < 300;
  } catch {
    return false;
  }
}

async function fetchProviderModels(provider, verifyChat = false) {
  const baseUrl = normalizeBaseUrl(provider.baseUrl);
  const headers = {};
  if (provider.apiKey && provider.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${provider.apiKey.trim()}`;
  }
  const resp = await requestUpstream(`${baseUrl}/models`, {
    method: 'GET',
    headers,
    timeoutMs: 8000
  });
  const chunks = [];
  for await (const c of resp) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`HTTP ${resp.statusCode}: ${text.slice(0, 120)}`);
  }
  const json = JSON.parse(text);
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  const ids = [...new Set(
    list
      .map((m) => (typeof m === 'string' ? m : m?.id))
      .filter((id) => typeof id === 'string' && id.trim() && !isNonChatModel(id))
  )];

  if (verifyChat && ids.length > 0 && ids.length <= 40) {
    const results = await Promise.all(ids.map(async (id) => ({ id, ok: await probeChatModel(provider, id) })));
    const working = results.filter((r) => r.ok).map((r) => r.id);
    if (working.length > 0) return working;
  }
  return ids;
}

async function aggregateModels() {
  const providers = loadProviders();
  const enabled = providers.filter((p) => p.enabled !== false);
  const allModels = [];
  let changed = false;

  await Promise.all(
    enabled.map(async (provider) => {
      let models = Array.isArray(provider.models) ? provider.models : [];
      if (models.length === 0) {
        try {
          const live = await fetchProviderModels(provider, true);
          if (live.length > 0) {
            models = live;
            provider.models = live;
            changed = true;
          }
        } catch {
          // Fallback to cached models
        }
      }
      for (const m of models) {
        const isFreeModel = Boolean(provider.isFree) || String(m).toLowerCase().includes(':free');
        const exposedId = isFreeModel ? `free/${provider.id}/${m}` : `${provider.id}/${m}`;
        allModels.push({
          id: exposedId,
          object: 'model',
          created: Math.floor(Date.now() / 1000),
          owned_by: provider.id
        });
      }
    })
  );

  if (changed) {
    saveProviders(providers);
  }
  return allModels.slice(0, 150);
}

function resolveRoute(modelName, providers) {
  const enabled = providers.filter((p) => p.enabled !== false);
  let normalized = String(modelName || '');
  if (normalized.startsWith('free/')) {
    normalized = normalized.slice(5);
  }
  const slashIdx = normalized.indexOf('/');
  if (slashIdx > 0) {
    const prefix = normalized.slice(0, slashIdx);
    const rest = normalized.slice(slashIdx + 1);
    const match = enabled.find((p) => p.id === prefix);
    if (match) {
      return { provider: match, upstreamModel: rest };
    }
  }
  for (const p of enabled) {
    if (Array.isArray(p.models) && p.models.includes(normalized)) {
      return { provider: p, upstreamModel: normalized };
    }
  }
  if (enabled.length > 0) {
    return { provider: enabled[0], upstreamModel: normalized };
  }
  return null;
}

function getAgyByomBin() {
  const localBin = path.join(process.env.LOCALAPPDATA || '', 'agy-byom', 'bin', 'agy-byom.exe');
  return fs.existsSync(localBin) ? localBin : 'agy-byom';
}

function runAgyByomSync(models) {
  return new Promise((resolve) => {
    const modelCsv = models.map((m) => m.id).join(',');
    if (!modelCsv) {
      resolve({ ok: false, error: 'No active models found to sync.' });
      return;
    }
    const env = { ...process.env, BYOM_API_KEY: 'local-no-key' };
    const bin = getAgyByomBin();
    const args = [
      'add-provider',
      '--id', 'local-ai-hub',
      '--name', 'Local AI Hub',
      '--api', 'openai-compatible',
      '--auth', 'bearer',
      '--base-url', `http://${HOST}:${PORT}/v1`,
      '--api-key-env', 'BYOM_API_KEY',
      '--model', modelCsv,
      '--json'
    ];
    execFile(bin, args, { env }, (err1, stdout1, stderr1) => {
      if (err1) {
        resolve({ ok: false, error: stderr1 || stdout1 || err1.message });
        return;
      }
      execFile(bin, ['sync-antigravity', '--unlock-orchestrator'], { env }, (err2, stdout2, stderr2) => {
        if (err2) {
          resolve({ ok: false, error: stderr2 || stdout2 || err2.message });
          return;
        }
        resolve({ ok: true, output: stdout2 || 'Synced to Antigravity.' });
      });
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS'
    });
    res.end();
    return;
  }

  try {
    if (req.method === 'GET' && pathname === '/') {
      const html = fs.readFileSync(INDEX_FILE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      const providers = loadProviders();
      sendJson(res, 200, {
        ok: true,
        port: PORT,
        providersCount: providers.length,
        enabledCount: providers.filter((p) => p.enabled !== false).length
      });
      return;
    }

    if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) {
      const data = await aggregateModels();
      sendJson(res, 200, { object: 'list', data });
      return;
    }

    if (req.method === 'POST' && (pathname === '/v1/chat/completions' || pathname === '/chat/completions')) {
      const body = await readBody(req);
      const providers = loadProviders();
      const route = resolveRoute(body.model, providers);
      if (!route) {
        sendJson(res, 503, { error: { message: 'No enabled providers configured in Local AI Hub.' } });
        return;
      }

      const upstreamUrl = `${normalizeBaseUrl(route.provider.baseUrl)}/chat/completions`;
      const forwardPayload = JSON.stringify({ ...body, model: route.upstreamModel });
      const headers = {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(forwardPayload)
      };
      if (route.provider.apiKey && route.provider.apiKey.trim()) {
        headers['Authorization'] = `Bearer ${route.provider.apiKey.trim()}`;
      }

      const upstreamResp = await requestUpstream(upstreamUrl, {
        method: 'POST',
        headers,
        body: forwardPayload,
        timeoutMs: 60000
      });

      const contentType = upstreamResp.headers['content-type'] || 'application/json';
      res.writeHead(upstreamResp.statusCode || 502, {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*'
      });

      upstreamResp.on('error', (err) => {
        if (!res.writableEnded) {
          res.end();
        }
      });
      upstreamResp.pipe(res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/providers') {
      const providers = loadProviders().map(sanitizeProviderForClient);
      sendJson(res, 200, { providers });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/providers') {
      const body = await readBody(req);
      const id = String(body.id || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      const name = String(body.name || id).trim();
      const baseUrl = normalizeBaseUrl(body.baseUrl);
      if (!id || !baseUrl || !/^https?:\/\//i.test(baseUrl)) {
        sendJson(res, 400, { error: 'Valid id and http(s) baseUrl are required.' });
        return;
      }

      const providers = loadProviders();
      const existingIdx = providers.findIndex((p) => p.id === id);
      const existing = existingIdx >= 0 ? providers[existingIdx] : null;
      const apiKeyVal = typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : (body.clearApiKey ? '' : (existing?.apiKey || ''));
      const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(baseUrl);
      const isFreeVal = body.isFree !== undefined ? Boolean(body.isFree) : (!apiKeyVal || isLocalUrl);
      const entry = {
        id,
        name,
        baseUrl,
        apiKey: apiKeyVal,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
        isFree: isFreeVal,
        models: Array.isArray(body.models) ? body.models : (existing?.models || [])
      };

      if (existingIdx >= 0) {
        providers[existingIdx] = entry;
      } else {
        providers.push(entry);
      }
      saveProviders(providers);
      sendJson(res, 200, { provider: sanitizeProviderForClient(entry) });
      return;
    }

    if (pathname.startsWith('/api/providers/')) {
      const parts = pathname.split('/').filter(Boolean);
      const id = parts[2];
      const action = parts[3];
      const providers = loadProviders();
      const idx = providers.findIndex((p) => p.id === id);
      if (idx < 0) {
        sendJson(res, 404, { error: 'Provider not found.' });
        return;
      }

      if (req.method === 'PATCH' && !action) {
        const body = await readBody(req);
        if (body.enabled !== undefined) providers[idx].enabled = Boolean(body.enabled);
        if (body.name !== undefined) providers[idx].name = String(body.name).trim();
        if (body.baseUrl !== undefined) providers[idx].baseUrl = normalizeBaseUrl(body.baseUrl);
        if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
          providers[idx].apiKey = body.apiKey.trim();
        } else if (body.clearApiKey) {
          providers[idx].apiKey = '';
        }
        saveProviders(providers);
        sendJson(res, 200, { provider: sanitizeProviderForClient(providers[idx]) });
        return;
      }

      if (req.method === 'DELETE' && !action) {
        providers.splice(idx, 1);
        saveProviders(providers);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && action === 'test') {
        try {
          const models = await fetchProviderModels(providers[idx], true);
          providers[idx].models = models;
          saveProviders(providers);
          sendJson(res, 200, { ok: true, models });
        } catch (err) {
          sendJson(res, 502, { ok: false, error: err.message });
        }
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/provider-save') {
      const body = await readBody(req);
      const id = String(body.id || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      const name = String(body.name || id).trim();
      const baseUrl = normalizeBaseUrl(body.baseUrl);
      if (!id || !baseUrl || !/^https?:\/\//i.test(baseUrl)) {
        sendJson(res, 400, { error: 'Valid id and http(s) baseUrl are required.' });
        return;
      }
      const providers = loadProviders();
      const existingIdx = providers.findIndex((p) => p.id === id);
      const existing = existingIdx >= 0 ? providers[existingIdx] : null;
      const apiKeyVal = typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : (body.clearApiKey ? '' : (existing?.apiKey || ''));
      const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(baseUrl);
      const isFreeVal = body.isFree !== undefined ? Boolean(body.isFree) : (!apiKeyVal || isLocalUrl);
      const entry = {
        id,
        name,
        baseUrl,
        apiKey: apiKeyVal,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
        isFree: isFreeVal,
        models: Array.isArray(body.models) ? body.models : (existing?.models || [])
      };
      if (existingIdx >= 0) providers[existingIdx] = entry;
      else providers.push(entry);
      saveProviders(providers);
      sendJson(res, 200, { provider: sanitizeProviderForClient(entry) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/provider-test') {
      const body = await readBody(req);
      const providers = loadProviders();
      const idx = providers.findIndex((p) => p.id === body.id);
      if (idx < 0) { sendJson(res, 404, { error: 'Provider not found.' }); return; }
      try {
        const models = await fetchProviderModels(providers[idx], true);
        providers[idx].models = models;
        saveProviders(providers);
        const allModels = await aggregateModels();
        await runAgyByomSync(allModels);
        sendJson(res, 200, { ok: true, models, synced: true });
      } catch (err) {
        sendJson(res, 502, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/provider-toggle') {
      const body = await readBody(req);
      const providers = loadProviders();
      const idx = providers.findIndex((p) => p.id === body.id);
      if (idx < 0) { sendJson(res, 404, { error: 'Provider not found.' }); return; }
      if (body.enabled !== undefined) providers[idx].enabled = Boolean(body.enabled);
      if (body.isFree !== undefined) providers[idx].isFree = Boolean(body.isFree);
      saveProviders(providers);
      const allModels = await aggregateModels();
      await runAgyByomSync(allModels);
      sendJson(res, 200, { provider: sanitizeProviderForClient(providers[idx]), synced: true });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/provider-delete') {
      const body = await readBody(req);
      const providers = loadProviders();
      const idx = providers.findIndex((p) => p.id === body.id);
      if (idx < 0) { sendJson(res, 404, { error: 'Provider not found.' }); return; }
      providers.splice(idx, 1);
      saveProviders(providers);
      const allModels = await aggregateModels();
      await runAgyByomSync(allModels);
      sendJson(res, 200, { ok: true, synced: true });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/sync-antigravity') {
      const models = await aggregateModels();
      const result = await runAgyByomSync(models);
      sendJson(res, result.ok ? 200 : 500, result);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Local AI Hub listening at http://${HOST}:${PORT}`);
});
