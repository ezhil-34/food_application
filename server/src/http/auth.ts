import type { NextFunction, Request, Response } from 'express';
import { config, isProduction } from '../config.js';
import { AppError } from '../lib/errors.js';
import type { Services } from '../services/index.js';
import type { User } from '../types.js';

const COOKIE = 'twiggy_session';

export function bearerToken(req: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '');
  return match?.[1] ?? null;
}

function cookieToken(req: Request): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && value) return value;
  }
  return null;
}

export const sessionToken = (req: Request) => bearerToken(req) ?? cookieToken(req);

/** The browser session lives in an HttpOnly cookie, so page scripts can never read it. */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: config.SESSION_TTL_MS,
  });
}

export const clearSessionCookie = (res: Response) => res.clearCookie(COOKIE, { path: '/' });

/** Cookies are sent automatically, so writes that rely on one must come from our own pages. */
export function requireSameOrigin(req: Request, _res: Response, next: NextFunction): void {
  const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (safeMethod || bearerToken(req) || !cookieToken(req)) return next();

  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  const sameOrigin = site ? site === 'same-origin' : !origin || URL.parse(origin)?.host === req.get('host');
  next(sameOrigin ? undefined : new AppError('CROSS_SITE_REQUEST', 'Cross-site requests are not allowed.', 403));
}

export type AuthedRequest = Request & { user: User };

export function authenticate(services: Services) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = sessionToken(req);
    const user = token ? await services.accounts.authenticate(token, 'api') : null;
    if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue.', 401);
    (req as AuthedRequest).user = user;
    next();
  };
}

export const currentUser = (req: Request) => (req as AuthedRequest).user;

export function requirePartner(req: Request, _res: Response, next: NextFunction): void {
  const user = currentUser(req);
  if (user.role !== 'partner' || !user.restaurant_id) {
    throw new AppError('PARTNER_ONLY', 'This needs a restaurant partner account.', 403);
  }
  next();
}

/** Demo partners can run the kitchen screen but not change what real diners see. */
export function refuseSandboxPartner(req: Request, _res: Response, next: NextFunction): void {
  if (currentUser(req).sandbox) {
    throw new AppError(
      'DEMO_READ_ONLY',
      'The demo kitchen can run orders and chat, but cannot change the live menu.',
      403,
    );
  }
  next();
}
