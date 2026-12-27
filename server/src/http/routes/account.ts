import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import type { Services } from '../../services/index.js';
import type { User } from '../../types.js';
import { authenticate, clearSessionCookie, currentUser, sessionToken, setSessionCookie } from '../auth.js';
import { accountLimiter, credentialLimiter } from '../limits.js';
import * as schemas from '../schemas.js';

export function evalRoutes(services: Services): Router {
  const router = Router();
  router.post('/token', accountLimiter, async (req, res) => {
    const user = await services.accounts.createSandboxUser(schemas.evalProfile.parse(req.body ?? {}));
    const { token, expires_at } = await services.accounts.issueToken(user, 'eval');
    const { id, diet, allergens, city, address, budget } = user;
    res.json({ token, expires_at, user: { id, diet, allergens, city, address, budget } });
  });
  return router;
}

export function authRoutes(services: Services): Router {
  const { accounts, catalogue, orders } = services;
  const router = Router();

  const startSession = async (res: Parameters<typeof setSessionCookie>[0], user: User) => {
    setSessionCookie(res, (await accounts.issueToken(user, 'web')).token);
    res.json({ user });
  };

  router.post('/signup', credentialLimiter, async (req, res) => {
    const { partner, ...input } = schemas.signUp.parse(req.body);
    await startSession(res, await accounts.signUp(input, partner));
  });

  router.post('/login', credentialLimiter, async (req, res) => {
    const { email, password, role } = schemas.signIn.parse(req.body);
    await startSession(res, await accounts.signIn(email, password, role));
  });

  /** Each demo visitor gets their own throwaway account, so there is no shared password to leak. */
  router.post('/demo', accountLimiter, async (req, res) => {
    if (!config.DEMO_ENABLED) throw new AppError('DEMO_DISABLED', 'Demo accounts are turned off.', 404);
    const { role, ...foodRules } = schemas.demo.parse(req.body ?? {});
    const restaurant = config.DEMO_PARTNER_RESTAURANT_ID
      ? catalogue.restaurant(config.DEMO_PARTNER_RESTAURANT_ID)
      : catalogue.listRestaurants().find((r) => r.is_open)!;
    if (role === 'partner') {
      const partner = await accounts.createSandboxUser(
        { name: 'Demo kitchen', city: restaurant.city, address: restaurant.name },
        restaurant.id,
      );
      return startSession(res, partner);
    }
    const user = await accounts.createSandboxUser({ name: 'Guest', city: restaurant.city, ...foodRules });
    // The past order comes from the demo kitchen, so the two demo accounts can write to each other.
    await orders.seedPastOrder(user, restaurant.id);
    return startSession(res, user);
  });

  router.post('/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await accounts.revoke(token);
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.use(authenticate(services));

  router.get('/me', (req, res) => {
    res.json({ user: currentUser(req) });
  });

  router.patch('/profile', async (req, res) => {
    res.json({ user: await accounts.updateProfile(currentUser(req), schemas.profilePatch.parse(req.body)) });
  });

  router.get('/assistants', async (req, res) => {
    res.json({ assistants: await accounts.listAssistants(currentUser(req)) });
  });

  router.post('/assistants', accountLimiter, async (req, res) => {
    const { label } = z.object({ label: z.string().trim().min(1).max(40) }).parse(req.body);
    res.status(201).json(await accounts.issueToken(currentUser(req), 'mcp', label));
  });

  router.delete('/assistants/:id', async (req, res) => {
    await accounts.revokeAssistant(currentUser(req), schemas.id.parse(req.params.id));
    res.status(204).end();
  });

  return router;
}
