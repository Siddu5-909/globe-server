'use strict';

/*
 * Routing proxy for the TEF_NH GPS & route navigation feature.
 *
 *  - Keeps the routing provider API key on the server (ORS_API_KEY env var).
 *  - Exposes POST /api/route for the browser; never returns the key.
 *  - Dependency-free: needs Node.js 18+ (uses the built-in fetch, http, crypto).
 *
 * Run locally:  set ORS_API_KEY=... && node server/server.js
 */

const http = require('http');
const { loadConfig } = require('./config');
const { createRouteProvider } = require('./providers');
const { ProviderError } = require('./providers/errors');
const { validateRouteRequest } = require('./validate');

const MAX_BODY_BYTES = 8 * 1024;

const { config, errors } = loadConfig();
if (errors.length) {
  for (const e of errors) console.error(`[config] ${e}`);
  console.error('[config] Refusing to start. See server/README.md.');
  process.exit(1);
}

const provider = createRouteProvider(config);

// ---- Simple fixed-window rate limiter (per client IP, in memory) ----
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowStart = now - 60000;
  const list = (hits.get(ip) || []).filter((t) => t > windowStart);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 10000) hits.clear(); // bound memory under abuse
  return list.length > config.rateLimitPerMinute;
}

function clientIp(req) {
  if (config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendError(res, err) {
  if (err instanceof ProviderError) {
    return sendJson(res, err.status, { error: { code: err.code, message: err.message } });
  }
  console.error('[server] unexpected error:', err && err.message);
  return sendJson(res, 500, { error: { code: 'INTERNAL', message: 'Unexpected server error.' } });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ProviderError('BAD_REQUEST', 'Request body too large.', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch (_) {
        reject(new ProviderError('BAD_REQUEST', 'Request body must be valid JSON.', 400));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCors(req, res);
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET' && url.pathname === '/healthz') {
    return sendJson(res, 200, { ok: true, provider: config.provider });
  }

  if (url.pathname === '/api/route') {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } });
    }
    if (rateLimited(clientIp(req))) {
      return sendJson(res, 429, { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' } });
    }
    try {
      const body = await readJsonBody(req);
      const input = validateRouteRequest(body);
      const route = await provider.route(input);
      return sendJson(res, 200, route);
    } catch (err) {
      return sendError(res, err);
    }
  }

  return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
});

server.listen(config.port, () => {
  console.log(`[server] route proxy listening on port ${config.port} (provider: ${config.provider})`);
  if (!config.allowedOrigins.length) {
    console.warn('[server] ALLOWED_ORIGINS is empty: browsers on other origins will be blocked by CORS.');
  }
});
