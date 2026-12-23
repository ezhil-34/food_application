import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { CITY_COORDS, PORT, ROOT_DIR } from './config.js';
import { COLLECTIONS, getDb } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import {
  createEvalUserWithToken,
  createSession,
  extractBearerToken,
  getUserByToken,
  hashPassword,
  mapUserDoc,
  requireAuth,
  requireRole,
  verifyPassword,
  type AuthenticatedRequest,
} from './lib/auth.js';
import { normalizeAllergen } from './lib/guardrails.js';
import {
  addHotelDish,
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  ensureCatalogueLoaded,
  getCatalogueMeta,
  getMenu,
  getRestaurantById,
  getUserUsualOrders,
  listOrders,
  listOrdersForRestaurant,
  placeOrder,
  previewOrder,
  searchDishes,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  updateOrderStatusByHotel,
  updateRestaurantOpenStatus,
  viewCart,
} from './services/commerce.js';
import { orderEvents, startOrderSimulator } from './services/orderSimulator.js';
import {
  getHotelChatMessages,
  getHotelChatThreadsForRestaurant,
  getHotelChatThreadsForUser,
  hotelChatEvents,
  sendHotelChatMessage,
} from './services/hotelChat.js';
import {
  addGroupOrderItem,
  checkoutGroupOrderToHostCart,
  createGroupOrder,
  getGroupOrder,
  groupOrderEvents,
  listHostGroupOrders,
  updateGroupOrderItemQty,
} from './services/groupOrders.js';
import { getWeatherAndTimeSuggestions } from './services/suggestions.js';
import { handleMcpRequest } from './mcp/server.js';
import { runGenieAgent } from './agent/genieAgent.js';
import type { Diet, OrderStatus, UserRole } from './types.js';

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '2mb' }));

function sendError(res: express.Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: 'Validation error', details: err.flatten() });
    return;
  }
  console.error('[API Error]', err);
  res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
}

// ------------------------------------------------------------
// Health & Dynamic Meta (no hardcoded frontend lists!)
// ------------------------------------------------------------
app.get('/api/health', async (_req, res) => {
  try {
    const meta = await getCatalogueMeta();
    res.json({
      ok: true,
      service: 'twiggy-genie',
      database: 'firestore',
      cities: meta.cities,
      cuisines: meta.cuisines,
      mcp_endpoint: '/mcp',
      eval_token_endpoint: '/api/eval/token',
    });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/meta', async (_req, res) => {
  try {
    res.json(await getCatalogueMeta());
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Required Evaluation Token Contract
// ------------------------------------------------------------
const evalProfileSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
  name: z.string().optional(),
});

app.post('/api/eval/token', async (req, res) => {
  try {
    const profile = evalProfileSchema.parse(req.body || {});
    const { user, token } = await createEvalUserWithToken(profile);
    res.status(201).json({
      token,
      user: {
        id: user.id,
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
        address: user.address,
      },
    });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Dual Auth (User & Hotel Partner) + Profile (M1)
// ------------------------------------------------------------
const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  role: z.enum(['user', 'hotel']).default('user'),
  restaurant_id: z.string().optional().nullable(),
  city: z.string().default('Bengaluru'),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().positive().default(500),
});

app.post('/api/auth/signup', async (req, res) => {
  try {
    const data = signupSchema.parse(req.body);
    const db = getDb();
    const emailLower = data.email.toLowerCase();
    const existingSnap = await db
      .collection(COLLECTIONS.users)
      .where('email', '==', emailLower)
      .limit(1)
      .get();

    if (!existingSnap.empty) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    let restaurantId: string | null = null;
    let city = CITY_COORDS[data.city] ? data.city : 'Bengaluru';
    let coords = CITY_COORDS[city];
    let address = data.address || coords.defaultAddress;

    if (data.role === 'hotel') {
      if (!data.restaurant_id) {
        res.status(400).json({ error: 'Please select a restaurant to manage for a Hotel Partner account.' });
        return;
      }
      const rest = await getRestaurantById(data.restaurant_id);
      if (!rest) {
        res.status(404).json({ error: `Restaurant ${data.restaurant_id} not found.` });
        return;
      }
      restaurantId = rest.id;
      city = rest.city;
      coords = CITY_COORDS[city] || coords;
      address = `${rest.name}, ${rest.city}`;
    }

    const { hash, salt } = hashPassword(data.password);
    const id = `${data.role === 'hotel' ? 'U_HOTEL_' : 'U_'}${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const allergens = [...new Set(data.allergens.map(normalizeAllergen).filter(Boolean))];

    const userDoc = {
      id,
      email: emailLower,
      name: data.name,
      role: data.role as UserRole,
      restaurant_id: restaurantId,
      password_hash: hash,
      password_salt: salt,
      city,
      address,
      lat: coords.lat,
      lng: coords.lng,
      diet: data.diet,
      allergens,
      budget: data.budget,
      is_eval: false,
      created_at: now,
    };

    await db.collection(COLLECTIONS.users).doc(id).set(userDoc);
    const user = mapUserDoc(userDoc);
    const token = await createSession(user.id);
    res.status(201).json({ token, user });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = z
      .object({ email: z.string().email(), password: z.string().min(1) })
      .parse(req.body);
    const db = getDb();
    const snap = await db
      .collection(COLLECTIONS.users)
      .where('email', '==', email.toLowerCase())
      .limit(1)
      .get();

    if (snap.empty) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const row = snap.docs[0].data();
    if (!verifyPassword(password, String(row.password_hash), String(row.password_salt))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const user = mapUserDoc(row);
    const token = await createSession(user.id);
    res.json({ token, user });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user, token: req.token });
});

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().optional(),
});

app.put('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const patch = updateProfileSchema.parse(req.body);
    const db = getDb();
    const city = patch.city && CITY_COORDS[patch.city] ? patch.city : user.city;
    const coords = CITY_COORDS[city];
    const allergens = patch.allergens
      ? [...new Set(patch.allergens.map(normalizeAllergen).filter(Boolean))]
      : user.allergens;
    const diet: Diet = patch.diet || user.diet;

    const updateData = {
      name: patch.name ?? user.name,
      city,
      address: patch.address ?? (patch.city && patch.city !== user.city ? coords.defaultAddress : user.address),
      lat: coords.lat,
      lng: coords.lng,
      diet,
      allergens,
      budget: patch.budget ?? user.budget,
    };

    const userRef = db.collection(COLLECTIONS.users).doc(user.id);
    await userRef.update(updateData);
    const updatedSnap = await userRef.get();
    res.json({ user: mapUserDoc(updatedSnap.data()!) });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/profile/usuals', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ usuals: await getUserUsualOrders(req.user!) });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Weather & Time-of-Day Suggestions (Open-Meteo API)
// ------------------------------------------------------------
app.get('/api/suggestions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const suggestion = await getWeatherAndTimeSuggestions(req.user!);
    res.json(suggestion);
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Hotel Partner Dashboard APIs (role = 'hotel')
// ------------------------------------------------------------
app.get('/api/hotel/dashboard', requireAuth, requireRole('hotel'), async (req: AuthenticatedRequest, res) => {
  try {
    const restId = req.user!.restaurant_id;
    if (!restId) {
      res.status(400).json({ error: 'Hotel account is not linked to a restaurant.' });
      return;
    }
    const [menu, orders, chats] = await Promise.all([
      getMenu(req.user!, { restaurant_id: restId, include_unsafe: true }),
      listOrdersForRestaurant(restId),
      getHotelChatThreadsForRestaurant(restId),
    ]);
    const revenue = orders
      .filter((o) => o.status !== 'CANCELLED')
      .reduce((sum, o) => sum + o.total, 0);
    const activeCount = orders.filter(
      (o) => !['DELIVERED', 'CANCELLED'].includes(o.status)
    ).length;

    res.json({
      restaurant: menu.restaurant,
      dishes: menu.dishes,
      orders,
      chats,
      stats: {
        total_orders: orders.length,
        active_orders: activeCount,
        revenue,
        rating: menu.restaurant.rating,
      },
    });
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/hotel/status', requireAuth, requireRole('hotel'), async (req: AuthenticatedRequest, res) => {
  try {
    const restId = req.user!.restaurant_id;
    if (!restId) {
      res.status(400).json({ error: 'No restaurant linked.' });
      return;
    }
    const { is_open } = z.object({ is_open: z.boolean() }).parse(req.body);
    const restaurant = await updateRestaurantOpenStatus(restId, is_open);
    res.json({ restaurant });
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/hotel/orders/:id/status', requireAuth, requireRole('hotel'), async (req: AuthenticatedRequest, res) => {
  try {
    const restId = req.user!.restaurant_id;
    if (!restId) {
      res.status(400).json({ error: 'No restaurant linked.' });
      return;
    }
    const { status, note } = z
      .object({
        status: z.enum(['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        note: z.string().optional(),
      })
      .parse(req.body);
    const order = await updateOrderStatusByHotel(restId, String(req.params.id), status as OrderStatus, note);
    orderEvents.emit('update', order);
    res.json({ order });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/hotel/menu', requireAuth, requireRole('hotel'), async (req: AuthenticatedRequest, res) => {
  try {
    const restId = req.user!.restaurant_id;
    if (!restId) {
      res.status(400).json({ error: 'No restaurant linked.' });
      return;
    }
    const input = z
      .object({
        name: z.string().min(2).max(80),
        veg_type: z.enum(['veg', 'egg', 'nonveg']).default('veg'),
        jain_friendly: z.boolean().default(false),
        spice_level: z.number().int().min(1).max(5).default(2),
        allergens: z.array(z.string()).default([]),
        price: z.number().positive(),
        prep_minutes: z.number().int().min(5).max(120).default(15),
      })
      .parse(req.body);
    const dish = await addHotelDish(restId, input);
    res.status(201).json({ dish });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Real-time Chat with Hotel (User <-> Hotel SSE + REST)
// ------------------------------------------------------------
app.get('/api/hotel-chat/stream', async (req, res) => {
  try {
    const token = extractBearerToken(req);
    const user = token ? await getUserByToken(token) : null;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const onMsg = (msg: { restaurant_id: string; user_id: string }) => {
      const relevant =
        (user.role === 'hotel' && msg.restaurant_id === user.restaurant_id) ||
        (user.role === 'user' && msg.user_id === user.id);
      if (relevant) {
        res.write(`event: hotel_message\ndata: ${JSON.stringify(msg)}\n\n`);
      }
    };

    hotelChatEvents.on('message', onMsg);
    const ping = setInterval(() => res.write(`: ping\n\n`), 25000);
    req.on('close', () => {
      clearInterval(ping);
      hotelChatEvents.off('message', onMsg);
    });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/hotel-chat/threads', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const threads =
      user.role === 'hotel' && user.restaurant_id
        ? await getHotelChatThreadsForRestaurant(user.restaurant_id)
        : await getHotelChatThreadsForUser(user.id);
    res.json({ threads });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/hotel-chat/:restaurantId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const restId = String(req.params.restaurantId);
    const targetUserId =
      user.role === 'hotel' && typeof req.query.user_id === 'string'
        ? req.query.user_id
        : user.id;
    const messages = await getHotelChatMessages(restId, targetUserId);
    res.json({ messages });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/hotel-chat/:restaurantId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const restId = String(req.params.restaurantId);
    const body = z
      .object({
        text: z.string().min(1).max(1000),
        user_id: z.string().optional(),
        user_name: z.string().optional(),
      })
      .parse(req.body);

    const targetUserId = user.role === 'hotel' ? body.user_id || '' : user.id;
    if (!targetUserId) {
      res.status(400).json({ error: 'user_id is required when hotel replies.' });
      return;
    }

    const msg = await sendHotelChatMessage({
      sender: user,
      restaurantId: restId,
      targetUserId,
      targetUserName: body.user_name,
      text: body.text,
    });
    res.status(201).json({ message: msg });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Group Orders (Shared Link where Friends Add Items)
// ------------------------------------------------------------
app.get('/api/groups', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ groups: await listHostGroupOrders(req.user!.id) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/groups', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { restaurant_id } = z.object({ restaurant_id: z.string() }).parse(req.body);
    const group = await createGroupOrder(req.user!, restaurant_id);
    res.status(201).json({ group });
  } catch (err) {
    sendError(res, err);
  }
});

// Public endpoint so friends opening a shared link can view the group & menu
app.get('/api/groups/:id', async (req, res) => {
  try {
    const group = await getGroupOrder(String(req.params.id));
    const dummyUser = {
      id: 'guest',
      email: 'guest@local',
      name: 'Guest',
      role: 'user' as const,
      city: group.city,
      address: group.city,
      lat: CITY_COORDS[group.city]?.lat ?? 12.9716,
      lng: CITY_COORDS[group.city]?.lng ?? 77.5946,
      diet: 'nonveg' as const,
      allergens: [],
      budget: 5000,
      is_eval: false,
      created_at: group.created_at,
    };
    const menu = await getMenu(dummyUser, { restaurant_id: group.restaurant_id, include_unsafe: true });
    res.json({ group, restaurant: menu.restaurant, dishes: menu.dishes });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/groups/:id/stream', (req, res) => {
  const groupId = String(req.params.id);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const onUpdate = (group: { id: string }) => {
    if (group.id === groupId) {
      res.write(`event: group_update\ndata: ${JSON.stringify(group)}\n\n`);
    }
  };
  groupOrderEvents.on('update', onUpdate);
  const ping = setInterval(() => res.write(`: ping\n\n`), 25000);
  req.on('close', () => {
    clearInterval(ping);
    groupOrderEvents.off('update', onUpdate);
  });
});

app.post('/api/groups/:id/items', async (req, res) => {
  try {
    const body = z
      .object({
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(20).default(1),
        added_by: z.string().min(1).max(40),
      })
      .parse(req.body);
    const group = await addGroupOrderItem(
      String(req.params.id),
      body.dish_id,
      body.quantity,
      body.added_by
    );
    res.status(201).json({ group });
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/groups/:id/items/:itemId', async (req, res) => {
  try {
    const { quantity } = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
    const group = await updateGroupOrderItemQty(
      String(req.params.id),
      String(req.params.itemId),
      quantity
    );
    res.json({ group });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/groups/:id/checkout', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await checkoutGroupOrderToHostCart(req.user!, String(req.params.id));
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Commerce API (M2)
// ------------------------------------------------------------
app.get('/api/restaurants', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const restaurants = await searchRestaurants(req.user!, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      veg_only: q.veg_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      open_only: q.open_only === 'false' ? false : true,
      limit: q.limit ? Number(q.limit) : 40,
    });
    res.json({ restaurants });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/restaurants/:id/menu', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const menu = await getMenu(req.user!, {
      restaurant_id: String(req.params.id),
      include_unsafe: q.include_unsafe === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
    });
    res.json(menu);
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/dishes/search', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const dishes = await searchDishes(req.user!, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json({ dishes });
  } catch (err) {
    sendError(res, err);
  }
});

// Cart
app.get('/api/cart', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ cart: await viewCart(req.user!) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/cart/items', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_restaurant: z.boolean().optional().default(false),
      })
      .parse(req.body);
    const result = await addToCart(req.user!, body.dish_id, body.quantity, {
      replace_restaurant: body.replace_restaurant,
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/cart/items/:dishId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const { quantity } = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
    const cart = await updateCartItemQuantity(req.user!, String(req.params.dishId), quantity);
    res.json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/cart', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ cart: await clearCart(req.user!) });
  } catch (err) {
    sendError(res, err);
  }
});

// Orders & Live SSE Stream (G3)
app.get('/api/orders/stream', async (req, res) => {
  try {
    const token = extractBearerToken(req);
    const user = token ? await getUserByToken(token) : null;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, user_id: user.id })}\n\n`);

    const onUpdate = (payload: { user_id: string; restaurant_id?: string }) => {
      if (
        payload.user_id === user.id ||
        (user.role === 'hotel' && payload.restaurant_id === user.restaurant_id)
      ) {
        res.write(`event: order_update\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    orderEvents.on('update', onUpdate);
    const ping = setInterval(() => res.write(`: ping\n\n`), 25000);
    req.on('close', () => {
      clearInterval(ping);
      orderEvents.off('update', onUpdate);
    });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/orders/preview', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await previewOrder(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        confirmation_id: z.string(),
        confirm_high_value: z.boolean().optional().default(false),
      })
      .parse(req.body);
    const order = await placeOrder(req.user!, body.confirmation_id, body.confirm_high_value);
    orderEvents.emit('update', order);
    res.status(201).json({ order });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ orders: await listOrders(req.user!) });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ order: await trackOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/orders/:id/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by user';
    res.json({ order: await cancelOrder(req.user!, String(req.params.id), reason) });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Genie Streaming Chat Agent (M4 + G1 + Hinglish)
// ------------------------------------------------------------
app.get('/api/chat/history', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const snap = await db
      .collection(COLLECTIONS.chatMessages)
      .where('user_id', '==', req.user!.id)
      .get();

    const messages = snap.docs
      .map((d) => d.data())
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .slice(-80)
      .map((r) => ({
        id: String(r.id),
        role: String(r.role),
        content: String(r.content),
        tool_calls: Array.isArray(r.tool_calls) ? r.tool_calls : [],
        created_at: String(r.created_at),
      }));
    res.json({ messages });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/chat/history', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const snap = await db
      .collection(COLLECTIONS.chatMessages)
      .where('user_id', '==', req.user!.id)
      .get();
    if (!snap.empty) {
      const batch = db.batch();
      for (const doc of snap.docs) batch.delete(doc.ref);
      await batch.commit();
    }
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ message: z.string().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message is required.' });
    return;
  }

  if (req.headers.accept?.includes('text/event-stream')) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    try {
      await runGenieAgent(req.user!, parsed.data.message, (evt) => {
        res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt.data)}\n\n`);
      });
    } catch (err) {
      res.write(
        `event: error\ndata: ${JSON.stringify({ error: err instanceof Error ? err.message : 'Agent error' })}\n\n`
      );
    } finally {
      res.end();
    }
    return;
  }

  try {
    const result = await runGenieAgent(req.user!, parsed.data.message);
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Streamable HTTP MCP Endpoint (M3)
// ------------------------------------------------------------
app.post('/mcp', handleMcpRequest);
app.get('/mcp', handleMcpRequest);
app.delete('/mcp', handleMcpRequest);

// ------------------------------------------------------------
// Serve built React frontend in production
// ------------------------------------------------------------
const webDist = path.join(ROOT_DIR, 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

async function bootstrap() {
  const seedStatus = await seedDatabase(false);
  console.log(
    `[Twiggy Firestore] Ready (${seedStatus.restaurants} restaurants, ${seedStatus.dishes} dishes, seeded=${seedStatus.seeded})`
  );
  await ensureCatalogueLoaded();
  startOrderSimulator();

  app.listen(PORT, () => {
    console.log(`[Twiggy Genie] Server listening on http://localhost:${PORT}`);
    console.log(`[Twiggy MCP]   Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
    console.log(`[Twiggy Eval]  Token endpoint: POST http://localhost:${PORT}/api/eval/token`);
  });
}

bootstrap().catch((err) => {
  console.error('[Twiggy Boot Failed]', err instanceof Error ? err.message : err);
  process.exit(1);
});
