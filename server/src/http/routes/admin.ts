import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import { safeEqual } from '../../lib/secrets.js';
import type { Services } from '../../services/index.js';
import type { AdminOverview } from '../../types.js';
import { bearerToken } from '../auth.js';
import { adminLimiter } from '../limits.js';
import * as schemas from '../schemas.js';

function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!config.ADMIN_KEY) {
    throw new AppError('ADMIN_DISABLED', 'The admin page is off. Set ADMIN_KEY on the server to use it.', 404);
  }
  const key = bearerToken(req);
  if (!key || !safeEqual(key, config.ADMIN_KEY)) {
    throw new AppError('WRONG_ADMIN_KEY', 'That admin key is not right.', 401);
  }
  next();
}

/** For whoever runs Twiggy. The key is sent with each request and is not kept in a cookie. */
export function adminRoutes({ catalogue, invites, accounts }: Services): Router {
  const router = Router();
  router.use(adminLimiter, requireAdmin);

  router.get('/overview', async (_req, res) => {
    const [all, staffed] = await Promise.all([invites.list(), accounts.staffedRestaurants()]);
    res.json({
      invites: all,
      restaurants: catalogue
        .listRestaurants()
        .map(({ id, name, city }) => ({ id, name, city, has_partner: staffed.has(id) })),
    } satisfies AdminOverview);
  });
  router.post('/invites', async (req, res) => {
    const { restaurant_id } = z.object({ restaurant_id: schemas.id }).parse(req.body);
    res.status(201).json(await invites.create(restaurant_id));
  });
  router.delete('/invites/:id', async (req, res) => {
    await invites.revoke(schemas.id.parse(req.params.id));
    res.status(204).end();
  });
  return router;
}
