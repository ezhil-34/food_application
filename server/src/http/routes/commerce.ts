import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import type { Services } from '../../services/index.js';
import { currentUser } from '../auth.js';
import { openEventStream } from '../sse.js';
import * as schemas from '../schemas.js';

const queryFlag = z.enum(['true', 'false']).transform((value) => value === 'true');
const queryNumber = z.coerce.number().positive();
const querySpice = z.coerce.number().int().min(0).max(5);

const searchQuery = z
  .object({
    query: z.string().max(80),
    city: z.string().max(40),
    cuisine: z.string().max(40),
    veg_only: queryFlag,
    jain_only: queryFlag,
    max_price: queryNumber,
    max_total: queryNumber,
    max_eta_minutes: queryNumber,
    min_rating: z.coerce.number().min(0).max(5),
    min_spice: querySpice,
    max_spice: querySpice,
    open_only: queryFlag,
    sort_by: z.enum(['rating', 'price', 'eta']),
    limit: z.coerce.number().int().min(1).max(50),
  })
  .partial();

const menuQuery = searchQuery
  .pick({
    query: true,
    veg_only: true,
    jain_only: true,
    max_price: true,
    max_total: true,
    min_spice: true,
    max_spice: true,
  })
  .extend({ include_unsafe: queryFlag.optional() });

const quantity = z.number().int().max(config.MAX_ITEM_QUANTITY);

export function commerceRoutes({ catalogue, carts, orders, handover, suggestions, bus }: Services): Router {
  const router = Router();

  router.get('/restaurants', (req, res) => {
    res.json(catalogue.search(currentUser(req), searchQuery.parse(req.query)));
  });
  router.get('/restaurants/:id/menu', (req, res) => {
    res.json(catalogue.menu(currentUser(req), req.params.id, menuQuery.parse(req.query)));
  });
  router.get('/suggestions', async (req, res) => {
    res.json(await suggestions.forUser(currentUser(req)));
  });

  router.get('/cart', async (req, res) => {
    res.json({ cart: await carts.view(currentUser(req)) });
  });
  router.post('/cart/items', async (req, res) => {
    const body = z
      .object({
        dish_id: schemas.id,
        quantity: quantity.min(1).default(1),
        replace_restaurant: z.boolean().default(false),
      })
      .parse(req.body);
    res.json(await carts.add(currentUser(req), body.dish_id, body.quantity, body));
  });
  router.put('/cart/items/:dishId', async (req, res) => {
    const body = z.object({ quantity: quantity.min(0) }).parse(req.body);
    res.json({ cart: await carts.setQuantity(currentUser(req), req.params.dishId, body.quantity) });
  });
  router.delete('/cart', async (req, res) => {
    res.json({ cart: await carts.clear(currentUser(req)) });
  });

  router.post('/orders/preview', async (req, res) => {
    res.json(await orders.preview(currentUser(req)));
  });
  router.post('/orders', async (req, res) => {
    const body = z
      .object({ confirmation_id: schemas.id, confirm_high_value: z.boolean().default(false) })
      .parse(req.body);
    res
      .status(201)
      .json({ order: await orders.place(currentUser(req), body.confirmation_id, body.confirm_high_value) });
  });
  router.get('/orders', async (req, res) => {
    res.json({ orders: await orders.list(currentUser(req)) });
  });
  router.get('/orders/:id', async (req, res) => {
    res.json({ order: await orders.track(currentUser(req), req.params.id) });
  });
  router.post('/orders/:id/cancel', async (req, res) => {
    const { reason } = z.object({ reason: z.string().max(200).optional() }).parse(req.body ?? {});
    res.json({ order: await orders.cancel(currentUser(req), req.params.id, reason) });
  });

  router.get('/orders/:id/delivery-code', async (req, res) => {
    res.json(await handover.codeFor(currentUser(req), req.params.id));
  });
  router.post('/orders/:id/received', async (req, res) => {
    res.json({ order: await handover.confirmReceipt(currentUser(req), req.params.id) });
  });

  /** One live stream per browser tab: order progress, cart changes from any assistant, kitchen messages. */
  router.get('/events', (req, res) => {
    const user = currentUser(req);
    const isKitchen = user.role === 'partner';
    const visible = (event: { user_id: string; restaurant_id: string; sandbox: boolean }) =>
      isKitchen
        ? event.restaurant_id === user.restaurant_id && (!user.sandbox || event.sandbox)
        : event.user_id === user.id;

    const listeners = {
      order: (order: Parameters<typeof visible>[0]) => visible(order) && stream.send('order', order),
      kitchen_message: (message: Parameters<typeof visible>[0]) =>
        visible(message) && stream.send('kitchen_message', message),
      cart: (change: { user_id: string; cart: unknown }) =>
        change.user_id === user.id && stream.send('cart', change.cart),
    };
    const stream = openEventStream(req, res, () => {
      bus.off('order', listeners.order);
      bus.off('kitchen_message', listeners.kitchen_message);
      bus.off('cart', listeners.cart);
    });
    bus.on('order', listeners.order);
    bus.on('kitchen_message', listeners.kitchen_message);
    bus.on('cart', listeners.cart);
  });

  return router;
}
