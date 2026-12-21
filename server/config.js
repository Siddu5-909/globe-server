'use strict';

/*
 * All secrets come from environment variables. Nothing secret lives in this repo.
 * See server/README.md for the full list and deployment steps.
 */

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Local viewer origins used when ALLOWED_ORIGINS is not set. Browsers on the public site are not
// in this list, so a forgotten setting never opens the API to the public site.
const LOCAL_DEV_ORIGINS = ['http://127.0.0.1:8090', 'http://localhost:8090'];

function loadConfig(env = process.env) {
  const provider = (env.ROUTE_PROVIDER || 'ors').trim().toLowerCase();
  const config = {
    port: Number(env.PORT) || 8080,
    provider,
    // Origins allowed to call the API from a browser, e.g. https://globe.rsisoftech.com
    allowedOrigins: parseList(env.ALLOWED_ORIGINS).length ? parseList(env.ALLOWED_ORIGINS) : LOCAL_DEV_ORIGINS.slice(),
    allowedOriginsFromEnv: parseList(env.ALLOWED_ORIGINS).length > 0,
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE) || 30,
    // Set to 1 only when the server sits behind a trusted reverse proxy (uses X-Forwarded-For).
    trustProxy: env.TRUST_PROXY === '1',
    orsApiKey: env.ORS_API_KEY || '',
    orsBaseUrl: env.ORS_BASE_URL || undefined
  };

  const errors = [];
  if (provider === 'ors' && !config.orsApiKey) {
    errors.push('ORS_API_KEY is required when ROUTE_PROVIDER=ors.');
  }
  return { config, errors };
}

module.exports = { loadConfig };
