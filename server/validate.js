'use strict';

const { ProviderError } = require('./providers/errors');

const MODES = ['walking', 'driving', 'cycling'];

// OpenRouteService accepts 2 to 50 coordinates in one directions request.
// Origin and destination use two of them, so at most 48 intermediate stops.
const MAX_WAYPOINTS = 48;

function isLonLat(value) {
  return Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) &&
    value[0] >= -180 && value[0] <= 180 &&
    value[1] >= -90 && value[1] <= 90;
}

/**
 * Validate a route request body:
 *   { mode, origin: [lon, lat], destination: [lon, lat], waypoints?: [[lon, lat], ...] }
 * waypoints are optional intermediate stops, kept in the order given.
 * Throws ProviderError (status 400) on any problem.
 */
function validateRouteRequest(body) {
  if (!body || typeof body !== 'object') {
    throw new ProviderError('BAD_REQUEST', 'Request body must be a JSON object.', 400);
  }
  if (!MODES.includes(body.mode)) {
    throw new ProviderError('BAD_REQUEST', `mode must be one of: ${MODES.join(', ')}.`, 400);
  }
  if (!isLonLat(body.origin)) {
    throw new ProviderError('BAD_REQUEST', 'origin must be [longitude, latitude] in WGS84.', 400);
  }
  if (!isLonLat(body.destination)) {
    throw new ProviderError('BAD_REQUEST', 'destination must be [longitude, latitude] in WGS84.', 400);
  }

  let waypoints = [];
  if (body.waypoints !== undefined && body.waypoints !== null) {
    if (!Array.isArray(body.waypoints)) {
      throw new ProviderError('BAD_REQUEST', 'waypoints must be an array of [longitude, latitude] pairs.', 400);
    }
    if (body.waypoints.length > MAX_WAYPOINTS) {
      throw new ProviderError('BAD_REQUEST', `At most ${MAX_WAYPOINTS} intermediate stops are allowed.`, 400);
    }
    body.waypoints.forEach((w, i) => {
      if (!isLonLat(w)) {
        throw new ProviderError('BAD_REQUEST', `waypoints[${i}] must be [longitude, latitude] in WGS84.`, 400);
      }
    });
    waypoints = body.waypoints.map((w) => [w[0], w[1]]);
  }

  return { mode: body.mode, origin: body.origin, destination: body.destination, waypoints };
}

module.exports = { validateRouteRequest, MODES, isLonLat, MAX_WAYPOINTS };
