'use strict';

/*
 * OpenRouteService (ORS) routing provider.
 *
 * Docs: https://openrouteservice.org/dev/#/api-docs/v2/directions/{profile}/geojson/post
 * The API key is read from the environment by server/config.js and is only ever
 * sent server-side. It is never returned to the browser or written to logs.
 *
 * To switch provider later, add a file next to this one with the same
 * `createProvider(options)` shape and select it with ROUTE_PROVIDER.
 */

const { ProviderError } = require('./errors');

const MODE_TO_PROFILE = {
  walking: 'foot-walking',   // pedestrian network
  driving: 'driving-car',    // road network, car
  cycling: 'cycling-regular' // bicycle network (not e-bike / motorcycle)
};

/*
 * Road access per travel mode, sent to ORS as options.avoid_features.
 * Only values confirmed in the ORS request-options docs for each profile are used:
 *   driving-car:     ferries, fords (highways/tollways are not avoided by default)
 *   foot-walking:    ferries (steps stay allowed: walking routes can use stairs)
 *   cycling-regular: ferries, steps (bicycles should not be routed over stairs)
 * Vehicle width is not sent: ORS documents a width restriction only for driving-hgv,
 * so sending it for driving-car could make every car route fail.
 */
const AVOID_BY_MODE = {
  walking: ['ferries'],
  driving: ['ferries', 'fords'],
  cycling: ['ferries', 'steps']
};

function buildOptions(mode) {
  const avoid = AVOID_BY_MODE[mode] || [];
  return avoid.length ? { avoid_features: avoid.slice() } : undefined;
}

// api.openrouteservice.org was retired (HTTP 410) in favour of api.heigit.org/openrouteservice.
// Same API key and request format; set ORS_BASE_URL to override.
const DEFAULT_BASE_URL = 'https://api.heigit.org/openrouteservice';
const TIMEOUT_MS = 20000;
const MAX_GEOMETRY_POINTS = 20000;
// ORS directions accept 2 to 50 coordinates per request (origin + stops + destination).
const MAX_LOCATIONS = 50;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ProviderError('UPSTREAM_TIMEOUT', 'Routing service timed out.', 504);
    }
    throw new ProviderError('UPSTREAM_NETWORK', 'Could not reach the routing service.', 502);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Normalise an ORS GeoJSON directions response into the app's route shape.
 * Exported for unit tests.
 */
function normaliseOrsResponse(data, mode) {
  const features = data && Array.isArray(data.features) ? data.features : [];
  if (!features.length) {
    throw new ProviderError('UPSTREAM_BAD_RESPONSE', 'Routing service returned an unexpected response.', 502);
  }

  function normaliseFeature(feature) {
    const coords = feature && feature.geometry && feature.geometry.coordinates;
    const summary = feature && feature.properties && feature.properties.summary;
    if (!Array.isArray(coords) || coords.length < 2 || !summary) return null;
    if (coords.length > MAX_GEOMETRY_POINTS) {
      throw new ProviderError('ROUTE_TOO_LARGE', 'Route geometry is too large to display.', 422);
    }
    const geometry = coords.map((c) => [Number(c[0]), Number(c[1])]);
    if (!geometry.every(([x, y]) => isFiniteNumber(x) && isFiniteNumber(y) &&
      x >= -180 && x <= 180 && y >= -90 && y <= 90)) return null;

    const steps = [];
    const segments = (feature.properties && feature.properties.segments) || [];
    for (const seg of segments) {
      for (const st of (seg.steps || [])) {
        steps.push({
          instruction: String(st.instruction || ''),
          name: String(st.name || ''),
          distance_m: Number(st.distance) || 0,
          duration_s: Number(st.duration) || 0
        });
      }
    }
    return {
      mode,
      provider: 'ors',
      distance_m: Number(summary.distance) || 0,
      duration_s: Number(summary.duration) || 0,
      geometry,
      steps
    };
  }

  const routes = features.map(normaliseFeature).filter(Boolean);
  if (!routes.length) {
    throw new ProviderError('UPSTREAM_BAD_RESPONSE', 'Routing service returned an unexpected response.', 502);
  }
  const primary = routes[0];
  primary.alternatives = routes.slice(1);
  return primary;
}

function createProvider(options) {
  const apiKey = options.apiKey;
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  return {
    name: 'ors',
    supportedModes: Object.keys(MODE_TO_PROFILE),

    /**
     * @param {{mode: string, origin: [number, number], destination: [number, number]}} req
     *        origin/destination are [lon, lat] in WGS84 (already validated by the caller).
     */
    async route(req) {
      const profile = MODE_TO_PROFILE[req.mode];
      if (!profile) {
        throw new ProviderError('UNSUPPORTED_MODE', `Mode "${req.mode}" is not supported.`, 400);
      }

      const options = buildOptions(req.mode);
      const waypoints = Array.isArray(req.waypoints) ? req.waypoints : [];
      // Order is origin, stops in the order given, then destination. All [lon, lat].
      const coordinates = [req.origin, ...waypoints, req.destination];
      if (coordinates.length > MAX_LOCATIONS) {
        throw new ProviderError('BAD_REQUEST', `At most ${MAX_LOCATIONS} coordinates are allowed per route.`, 400);
      }
      // Alternatives are requested only for a plain origin-to-destination route.
      // Unverified for ORS with intermediate stops, so they are not requested then.
      const alternatives = waypoints.length === 0
        ? { alternative_routes: { target_count: 3, weight_factor: 1.4, share_factor: 0.6 } }
        : {};

      const url = `${baseUrl}/v2/directions/${profile}/geojson`;
      const res = await fetchWithTimeout(fetchImpl, url, {
        method: 'POST',
        headers: {
          Authorization: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/geo+json, application/json'
        },
        body: JSON.stringify({
          coordinates,
          instructions: true,
          ...alternatives,
          ...(options ? { options } : {})
        })
      }, TIMEOUT_MS);

      if (!res.ok) {
        // Do not forward provider bodies verbatim: they can echo request details.
        if (res.status === 401 || res.status === 403) {
          throw new ProviderError('SERVICE_AUTH', 'Routing service rejected the server credentials.', 502);
        }
        if (res.status === 429) {
          throw new ProviderError('QUOTA_EXCEEDED', 'Routing service quota reached. Try again later.', 429);
        }
        if (res.status === 400 || res.status === 404) {
          throw new ProviderError('NO_ROUTE', `No ${req.mode} route found between these points.`, 422);
        }
        throw new ProviderError('UPSTREAM_ERROR', 'Routing service error.', 502);
      }

      let data;
      try {
        data = await res.json();
      } catch (_) {
        throw new ProviderError('UPSTREAM_BAD_RESPONSE', 'Routing service returned invalid JSON.', 502);
      }
      return normaliseOrsResponse(data, req.mode);
    }
  };
}

module.exports = { createProvider, normaliseOrsResponse, buildOptions, MODE_TO_PROFILE };
