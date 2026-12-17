// Rate limits for the public placement endpoints. Keyed by client address (trusted through loopback proxies only,
// see app.js). Responses use the same JSON shape as the rest of the API.
const rateLimit = require("express-rate-limit");
const env = require("../config/env");

const MINUTE = 60 * 1000;

// enforceInTests is used only by the limiter's own test; every other caller honours the test-only switch.
function createPlacementLimiter({ windowMs, max, message, enforceInTests = false }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.placement.rateLimitDisabled && !enforceInTests,
    handler: (_req, res) => {
      res.status(429).json({ success: false, message });
    },
  });
}

const TOO_MANY = "Demasiadas solicitudes. Espera unos minutos y vuelve a intentarlo. / Too many requests. Please wait a few minutes and try again.";

module.exports = {
  // A learner creates one attempt per session. Thirty per hour per address is generous for a classroom.
  createLimiter: createPlacementLimiter({ windowMs: 60 * MINUTE, max: 30, message: TOO_MANY }),
  // Nine recordings plus retries per attempt. Two hundred per 15 minutes covers a shared classroom network.
  uploadLimiter: createPlacementLimiter({ windowMs: 15 * MINUTE, max: 200, message: TOO_MANY }),
  finalizeLimiter: createPlacementLimiter({ windowMs: 15 * MINUTE, max: 30, message: TOO_MANY }),
  c1Limiter: createPlacementLimiter({ windowMs: 15 * MINUTE, max: 60, message: TOO_MANY }),
  createPlacementLimiter,
};
