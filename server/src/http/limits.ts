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

const limiter = (windowMs: number, limit: number, keyGenerator: (req: Request) => string) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !config.RATE_LIMIT_ENABLED,
    message: { error: 'Too many requests. Wait a moment and try again.', code: 'RATE_LIMITED' },
  });

export const apiLimiter = limiter(MINUTE, 600, byAddress);
export const credentialLimiter = limiter(10 * MINUTE, 20, byAddress);
export const accountLimiter = limiter(MINUTE, 120, byAddress);
export const chatLimiter = limiter(MINUTE, 30, byCaller);
export const mcpLimiter = limiter(MINUTE, 300, byCaller);
