import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { CITY_COORDS, PORT, ROOT_DIR } from './config.js';
import { getDb } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import {
  createEvalUserWithToken,
  createSession,
  extractBearerToken,
  getUserByToken,
  hashPassword,
  mapUserRow,
  requireAuth,
  verifyPassword,
  type AuthenticatedRequest,
} from './lib/auth.js';
import { normalizeAllergen } from './lib/guardrails.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  getUserUsualOrders,
  listOrders,
  placeOrder,
  previewOrder,
  searchDishes,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from './services/commerce.js';
import { orderEvents, startOrderSimulator } from './services/orderSimulator.js';
import { handleMcpRequest } from './mcp/server.js';
import { runGenieAgent } from './agent/genieAgent.js';
import type { Diet } from './types.js';

// Ensure DB schema exists & is seeded on boot
const seedStatus = seedDatabase(false);
console.log(
  `[Twiggy DB] Ready (${seedStatus.restaurants} restaurants, ${seedStatus.dishes} dishes, seeded=${seedStatus.seeded})`
);

// Start background order lifecycle simulator
startOrderSimulator();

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
// Health & Meta
// ------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'twiggy-genie',
    cities: Object.keys(CITY_COORDS),
    mcp_endpoint: '/mcp',
    eval_token_endpoint: '/api/eval/token',
  });
});

// ------------------------------------------------------------
// Required Evaluation Token Contract
// POST /api/eval/token
// Body: { diet, allergens, city, budget }
// Returns: { token, user }
// ------------------------------------------------------------
const evalProfileSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
  name: z.string().optional(),
});

app.post('/api/eval/token', (req, res) => {
  try {
    const profile = evalProfileSchema.parse(req.body || {});
    const { user, token } = createEvalUserWithToken(profile);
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
// Auth & Profile (M1)
// ------------------------------------------------------------
const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  city: z.string().default('Bengaluru'),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().positive().default(500),
});

app.post('/api/auth/signup', (req, res) => {
  try {
    const data = signupSchema.parse(req.body);
    const db = getDb();
    const existing = db.prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`).get(data.email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const city = CITY_COORDS[data.city] ? data.city : 'Bengaluru';
    const coords = CITY_COORDS[city];
    const { hash, salt } = hashPassword(data.password);
    const id = `U_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const allergens = [...new Set(data.allergens.map(normalizeAllergen).filter(Boolean))];

    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, password_salt, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      data.email.toLowerCase(),
      data.name,
      hash,
      salt,
      city,
      data.address || coords.defaultAddress,
      coords.lat,
      coords.lng,
      data.diet,
      JSON.stringify(allergens),
      data.budget,
      now
    );

    const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as Record<string, unknown>;
    const user = mapUserRow(row);
    const token = createSession(user.id);
    res.status(201).json({ token, user });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = z
      .object({ email: z.string().email(), password: z.string().min(1) })
      .parse(req.body);
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM users WHERE LOWER(email) = LOWER(?)`)
      .get(email) as Record<string, unknown> | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash), String(row.password_salt))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const user = mapUserRow(row);
    const token = createSession(user.id);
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

app.put('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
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

    db.prepare(
      `UPDATE users SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ? WHERE id = ?`
    ).run(
      patch.name ?? user.name,
      city,
      patch.address ?? (patch.city && patch.city !== user.city ? coords.defaultAddress : user.address),
      coords.lat,
      coords.lng,
      diet,
      JSON.stringify(allergens),
      patch.budget ?? user.budget,
      user.id
    );

    const updated = mapUserRow(
      db.prepare(`SELECT * FROM users WHERE id = ?`).get(user.id) as Record<string, unknown>
    );
    res.json({ user: updated });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/profile/usuals', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ usuals: getUserUsualOrders(req.user!) });
});

// ------------------------------------------------------------
// Commerce API (M2)
// ------------------------------------------------------------
app.get('/api/restaurants', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const restaurants = searchRestaurants(req.user!, {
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

app.get('/api/restaurants/:id/menu', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const menu = getMenu(req.user!, {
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

app.get('/api/dishes/search', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const dishes = searchDishes(req.user!, {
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
app.get('/api/cart', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ cart: viewCart(req.user!) });
});

app.post('/api/cart/items', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_restaurant: z.boolean().optional().default(false),
      })
      .parse(req.body);
    const result = addToCart(req.user!, body.dish_id, body.quantity, {
      replace_restaurant: body.replace_restaurant,
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const { quantity } = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
    const cart = updateCartItemQuantity(req.user!, String(req.params.dishId), quantity);
    res.json({ cart });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/cart', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ cart: clearCart(req.user!) });
});

// Orders & Live SSE Stream (G3)
app.get('/api/orders/stream', (req, res) => {
  const token = extractBearerToken(req);
  const user = token ? getUserByToken(token) : null;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, user_id: user.id })}\n\n`);

  const onUpdate = (payload: { user_id: string }) => {
    if (payload.user_id !== user.id) return;
    res.write(`event: order_update\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  orderEvents.on('update', onUpdate);
  const ping = setInterval(() => {
    res.write(`: ping\n\n`);
  }, 25000);

  req.on('close', () => {
    clearInterval(ping);
    orderEvents.off('update', onUpdate);
  });
});

app.post('/api/orders/preview', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const preview = previewOrder(req.user!);
    res.json(preview);
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/orders', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const body = z
      .object({
        confirmation_id: z.string(),
        confirm_high_value: z.boolean().optional().default(false),
      })
      .parse(req.body);
    const order = placeOrder(req.user!, body.confirmation_id, body.confirm_high_value);
    res.status(201).json({ order });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/orders', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ orders: listOrders(req.user!) });
});

app.get('/api/orders/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json({ order: trackOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/orders/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by user';
    res.json({ order: cancelOrder(req.user!, String(req.params.id), reason) });
  } catch (err) {
    sendError(res, err);
  }
});

// ------------------------------------------------------------
// Genie Streaming Chat Agent (M4 + G1)
// ------------------------------------------------------------
app.get('/api/chat/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, role, content, tool_calls_json, created_at
       FROM chat_messages
       WHERE user_id = ?
       ORDER BY created_at ASC LIMIT 80`
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  const messages = rows.map((r) => ({
    id: String(r.id),
    role: String(r.role),
    content: String(r.content),
    tool_calls: JSON.parse(String(r.tool_calls_json || '[]')),
    created_at: String(r.created_at),
  }));
  res.json({ messages });
});

app.delete('/api/chat/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  db.prepare(`DELETE FROM chat_messages WHERE user_id = ?`).run(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ message: z.string().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message is required.' });
    return;
  }

  // Streamable SSE response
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

  // Non-streaming JSON mode (handy for tests/evals)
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

app.listen(PORT, () => {
  console.log(`[Twiggy Genie] Server listening on http://localhost:${PORT}`);
  console.log(`[Twiggy MCP]   Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`[Twiggy Eval]  Token endpoint: POST http://localhost:${PORT}/api/eval/token`);
});
