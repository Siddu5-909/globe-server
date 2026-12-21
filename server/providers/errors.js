'use strict';

/** Error with a stable machine-readable code and an HTTP status for the client. */
class ProviderError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status || 500;
  }
}

module.exports = { ProviderError };
