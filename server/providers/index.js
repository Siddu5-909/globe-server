'use strict';

const ors = require('./ors');

/**
 * Build the configured routing provider. The provider is chosen with the
 * ROUTE_PROVIDER environment variable so it can be changed without code edits
 * in the browser.
 */
function createRouteProvider(config, fetchImpl) {
  switch (config.provider) {
    case 'ors':
      return ors.createProvider({
        apiKey: config.orsApiKey,
        baseUrl: config.orsBaseUrl,
        fetchImpl
      });
    default:
      throw new Error(`Unknown ROUTE_PROVIDER "${config.provider}". Supported: ors`);
  }
}

module.exports = { createRouteProvider };
