const config = require('../../../../config');

/**
 * CORS Middleware (Interface Layer)
 * Production-ready Cross-Origin Resource Sharing handler.
 * Dynamically whitelists origins based on CORS_ALLOWED_ORIGINS via config.
 */
function corsMiddleware(req, res) {
  const testCorsOverride = process.env.NODE_ENV === 'test' && process.env.CORS_ALLOWED_ORIGINS
    ? process.env.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  const rawAllowedOrigins = testCorsOverride || config.cors.allowedOrigins || ['*'];
  const normalizedAllowedOrigins = rawAllowedOrigins.map(o => (o === '*' ? '*' : String(o).trim().replace(/\/+$/, '')));
  const requestOrigin = req.headers.origin;
  const normalizedRequestOrigin = requestOrigin ? String(requestOrigin).trim().replace(/\/+$/, '') : '';

  let isSameHost = false;
  if (requestOrigin) {
    try {
      const reqHostHeader = (req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim().toLowerCase();
      const originHost = new URL(requestOrigin).host.toLowerCase();
      if (reqHostHeader && originHost === reqHostHeader) {
        isSameHost = true;
      }
    } catch (e) {}
  }

  let isAllowed = false;
  let originToSet = '';
  let allowCredentials = false;

  if (!requestOrigin) {
    // Same-origin request (direct browser navigation, curl, server-to-server)
    isAllowed = true;
  } else if (isSameHost || normalizedAllowedOrigins.includes(normalizedRequestOrigin)) {
    isAllowed = true;
    originToSet = requestOrigin;
    allowCredentials = true;
  } else if (
    // Allow local development addresses automatically in non-production only
    !config.app.isProd &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(requestOrigin)
  ) {
    isAllowed = true;
    originToSet = requestOrigin;
    allowCredentials = true;
  } else if (normalizedAllowedOrigins.includes('*')) {
    isAllowed = true;
    originToSet = '*';
    allowCredentials = false; // Wildcard cannot be used with credentials
  }

  if (isAllowed && originToSet) {
    res.setHeader('Access-Control-Allow-Origin', originToSet);
    if (allowCredentials) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Vary', 'Origin');
  }


  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Dashboard-Auth, x-filename');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400'); // Cache preflight response for 24h

  // Handle CORS Preflight request
  if (req.method === 'OPTIONS') {
    if (!isAllowed) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, message: 'CORS policy: Origin này không được phép truy cập!' }));
      return true;
    }
    res.writeHead(204);
    res.end();
    return true; // Preflight handled
  }

  return false;
}

module.exports = corsMiddleware;
