import { Router, type Request } from 'express';
import { z } from 'zod';
import { dishAllergens } from '../../lib/allergens.js';
import { AppError } from '../../lib/errors.js';
import { MENU } from '../../lib/reference.js';
import { looksLikeInstructions, stripHidden } from '../../lib/untrusted.js';
import type { Services } from '../../services/index.js';
import { ORDER_STATUSES, VEG_TYPES } from '../../types.js';
import { authenticate, currentUser, refuseSandboxPartner, requirePartner, sessionToken } from '../auth.js';
import { accountLimiter } from '../limits.js';
import * as schemas from '../schemas.js';
import { openEventStream } from '../sse.js';

/** Friends join from a link without an account, so reading and joining are public. */
export function groupRoutes(services: Services): Router {
  const { groups, catalogue, bus, accounts } = services;
  const router = Router();
  const signedIn = authenticate(services);

  router.get('/', signedIn, async (req, res) => {
    res.json({ groups: await groups.listHosted(currentUser(req)) });
  });
  router.post('/', signedIn, async (req, res) => {
    const { restaurant_id } = z.object({ restaurant_id: schemas.id }).parse(req.body);
    res.status(201).json({ group: await groups.create(currentUser(req), restaurant_id) });
  });
  router.post('/:id/checkout', signedIn, async (req, res) => {
    res.json(await groups.checkout(currentUser(req), String(req.params.id)));
  });

  router.get('/:id', async (req, res) => {
    const group = await groups.get(req.params.id);
    const guest = {
      diet: 'nonveg' as const,
      allergens: [],
      city: group.city,
      ...catalogue.centreOf(group.city),
    };
    res.json({ group, ...catalogue.menu(guest, group.restaurant_id) });
  });
  router.post('/:id/join', accountLimiter, async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(40) }).parse(req.body);
    res.status(201).json(await groups.join(String(req.params.id), stripHidden(name)));
  });
  router.put('/:id/items/:dishId', async (req: Request<{ id: string; dishId: string }>, res) => {
    const { quantity } = z.object({ quantity: z.number().int().min(0) }).parse(req.body);
    const token = sessionToken(req);
    const actor = {
      guestToken: req.get('x-guest-token'),
      user: token ? await accounts.authenticate(token, 'api') : null,
    };
    res.json({ group: await groups.setItem(req.params.id, actor, req.params.dishId, quantity) });
  });
  router.get('/:id/events', async (req, res) => {
    const { id } = await groups.get(req.params.id);
    const onChange = (group: { id: string }) => group.id === id && stream.send('group', group);
    const stream = openEventStream(req, res, () => bus.off('group', onChange));
    bus.on('group', onChange);
  });
  return router;
}

/** A rider has no account. The link they were given opens one delivery and nothing else. */
export function deliveryRoutes({ handover }: Services): Router {
  const router = Router();
  router.get('/:token', async (req, res) => {
    res.json({ delivery: await handover.riderView(req.params.token) });
  });
  router.post('/:token', accountLimiter, async (req, res) => {
    const { code } = z.object({ code: schemas.deliveryCode }).parse(req.body);
    res.json({ delivery: await handover.completeByRider(String(req.params.token), code) });
  });
  return router;
}

export function kitchenChatRoutes({ kitchen, handover }: Services): Router {
  const router = Router();
  router.get('/threads', async (req, res) => {
    res.json({ threads: await kitchen.threadsForDiner(currentUser(req)) });
  });
  router.post('/:restaurantId/read', async (req, res) => {
    await kitchen.markReadByDiner(currentUser(req), req.params.restaurantId);
    res.status(204).end();
  });
  router.get('/:restaurantId/messages', async (req, res) => {
    res.json({ messages: await kitchen.thread(req.params.restaurantId, currentUser(req).id) });
  });
  router.post('/:restaurantId/messages', async (req, res) => {
    const { text } = z.object({ text: schemas.messageText }).parse(req.body);
    await handover.refuseCodeInMessage(currentUser(req), text);
    res.status(201).json({ message: await kitchen.sendFromDiner(currentUser(req), req.params.restaurantId, text) });
  });
  return router;
}

const newDish = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[\p{L}\p{N}\p{M} &'(),.\-/]+$/u, 'Use letters, numbers and simple punctuation.'),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean().default(false),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().trim().min(1).max(40)).max(10),
  price: z.number().int().min(10).max(10_000),
  prep_minutes: z.number().int().min(5).max(120),
});

const MEAT = new RegExp(`\\b(${MENU.meat_words.join('|')})s?\\b`, 'i');

export function partnerRoutes({ catalogue, orders, handover, kitchen }: Services): Router {
  const router = Router();
  router.use(requirePartner);
  const restaurantOf = (req: Request) => currentUser(req).restaurant_id!;

  router.get('/dashboard', async (req, res) => {
    const partner = currentUser(req);
    const placed = await orders.listForPartner(partner);
    const { restaurant, dishes } = catalogue.menu(partner, restaurantOf(req), { include_unsafe: true });
    res.json({ restaurant, dishes, orders: placed, read_only: partner.sandbox });
  });

  router.patch('/restaurant', refuseSandboxPartner, async (req, res) => {
    const { is_open } = z.object({ is_open: z.boolean() }).parse(req.body);
    await catalogue.setOpen(restaurantOf(req), is_open);
    res.json({ is_open });
  });

  router.post('/dishes', refuseSandboxPartner, async (req, res) => {
    const input = newDish.parse(req.body);
    if (looksLikeInstructions(input.name)) {
      throw new AppError('INVALID_DISH_NAME', 'That dish name reads like an instruction. Use a plain name.');
    }
    if (input.veg_type !== 'nonveg' && MEAT.test(input.name)) {
      throw new AppError('LABEL_MISMATCH', `"${input.name}" sounds non-vegetarian. Fix the label or the name.`);
    }
    if (input.veg_type === 'veg' && dishAllergens(input).includes('egg')) {
      throw new AppError('LABEL_MISMATCH', `"${input.name}" sounds like it contains egg. Fix the label or the name.`);
    }
    if (input.jain_friendly && input.veg_type !== 'veg') {
      throw new AppError('LABEL_MISMATCH', 'A Jain-friendly dish has to be vegetarian.');
    }
    res.status(201).json({ dish: await catalogue.addDish(restaurantOf(req), input) });
  });

  router.post('/orders/:id/status', async (req, res) => {
    const { status } = z.object({ status: z.enum(ORDER_STATUSES) }).parse(req.body);
    const partner = currentUser(req);
    const order = await orders.transition(req.params.id, status, {
      via: 'kitchen',
      authorise: (candidate) =>
        candidate.restaurant_id === partner.restaurant_id && (!partner.sandbox || candidate.sandbox),
    });
    res.json({ order });
  });

  router.get('/orders/:id/rider-link', async (req, res) => {
    res.json({ token: await handover.riderToken(currentUser(req), req.params.id) });
  });
  router.post('/orders/:id/handover', async (req, res) => {
    const { code } = z.object({ code: schemas.deliveryCode }).parse(req.body);
    res.json({ order: await handover.completeFromKitchen(currentUser(req), req.params.id, code) });
  });
  router.post('/orders/:id/undelivered', async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    res.json({ order: await handover.reportUndelivered(currentUser(req), req.params.id, stripHidden(reason)) });
  });

  router.get('/threads', async (req, res) => {
    res.json({ threads: await kitchen.threadsForPartner(currentUser(req)) });
  });
  router.post('/customers/:userId/read', async (req, res) => {
    await kitchen.markReadByPartner(currentUser(req), req.params.userId);
    res.status(204).end();
  });
  router.get('/customers/:userId/messages', async (req, res) => {
    res.json({ messages: await kitchen.threadForPartner(currentUser(req), req.params.userId) });
  });
  router.post('/customers/:userId/messages', async (req, res) => {
    const { text } = z.object({ text: schemas.messageText }).parse(req.body);
    res.status(201).json({ message: await kitchen.sendFromPartner(currentUser(req), req.params.userId, text) });
  });
  return router;
}
