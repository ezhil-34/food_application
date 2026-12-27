import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from '../config.js';
import { sha256 } from '../lib/secrets.js';
import { sessionToken } from './auth.js';

const MINUTE = 60_000;

const byAddress = (req: Request) => ipKeyGenerator(req.ip ?? '');
const byCaller = (req: Request) => {
  const token = sessionToken(req);
  return token ? sha256(token) : byAddress(req);
};

const limiter = (
  windowMs: number,
  limit: number,
  keyGenerator: (req: Request) => string,
  options: { skipSuccessfulRequests?: boolean } = {},
) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator,
    ...options,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !config.RATE_LIMIT_ENABLED,
    message: { error: 'Too many requests. Wait a moment and try again.', code: 'RATE_LIMITED' },
  });

export const apiLimiter = limiter(MINUTE, config.RATE_LIMIT_API, byAddress);
export const credentialLimiter = limiter(10 * MINUTE, config.RATE_LIMIT_SIGN_IN, byAddress);
/** Only failures count, so working in the admin page is never slowed down. */
export const adminLimiter = limiter(10 * MINUTE, config.RATE_LIMIT_ADMIN, byAddress, { skipSuccessfulRequests: true });
export const accountLimiter = limiter(MINUTE, config.RATE_LIMIT_ACCOUNTS, byAddress);
export const chatLimiter = limiter(MINUTE, config.RATE_LIMIT_CHAT, byCaller);
export const mcpLimiter = limiter(MINUTE, config.RATE_LIMIT_MCP, byCaller);
