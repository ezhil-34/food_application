import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import {
  CONFIRMATION_TTL_MS,
  DELIVERY_FEE,
  TAX_RATE,
} from '../config.js';
import { calculateEtaMinutes } from '../lib/geo.js';
import {
  checkDishSafety,
  normalizeAllergen,
  requiresHighValueConfirmation,
  sanitizeRestaurantDescription,
} from '../lib/guardrails.js';
import type {
  CartItemView,
  CartView,
  Dish,
  DishView,
  OrderStatus,
  OrderView,
  Restaurant,
  RestaurantView,
  StatusEvent,
  User,
} from '../types.js';

export class CommerceError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(message: string, code = 'COMMERCE_ERROR', status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function parseJsonArray<T = string>(val: unknown): T[] {
  try {
    return JSON.parse(String(val || '[]')) as T[];
  } catch {
    return [];
  }
}

function mapRestaurant(row: Record<string, unknown>): Restaurant {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: String(row.open_hours),
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

function mapDish(row: Record<string, unknown>): Dish {
  return {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    veg_type: String(row.veg_type) as Dish['veg_type'],
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: parseJsonArray<string>(row.allergens),
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function mapOrder(row: Record<string, unknown>): OrderView {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    items: parseJsonArray(row.items_json),
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    status: String(row.status) as OrderStatus,
    status_history: parseJsonArray<StatusEvent>(row.status_history_json),
    delivery_address: String(row.delivery_address),
    confirmation_id: String(row.confirmation_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
}

export function searchRestaurants(user: User, params: SearchRestaurantsParams = {}): RestaurantView[] {
  const db = getDb();
  const city = params.city || user.city;
  const rows = db
    .prepare(`SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)`)
    .all(city) as Array<Record<string, unknown>>;

  const dishesByRest = new Map<string, Dish[]>();
  const allDishRows = db
    .prepare(
      `SELECT d.* FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE LOWER(r.city) = LOWER(?)`
    )
    .all(city) as Array<Record<string, unknown>>;

  for (const dr of allDishRows) {
    const d = mapDish(dr);
    const list = dishesByRest.get(d.restaurant_id) || [];
    list.push(d);
    dishesByRest.set(d.restaurant_id, list);
  }

  const results: RestaurantView[] = [];
  const q = params.query?.trim().toLowerCase() || '';

  for (const rr of rows) {
    const r = mapRestaurant(rr);
    if (params.open_only !== false && !r.is_open) {
      // Allow explicit query matching a closed restaurant so user sees it's closed
      if (!q || !r.name.toLowerCase().includes(q)) continue;
    }
    if (params.cuisine && r.cuisine.toLowerCase() !== params.cuisine.toLowerCase()) continue;
    if (params.min_rating && r.rating < params.min_rating) continue;

    const restDishes = dishesByRest.get(r.id) || [];
    const safeDishes = restDishes.filter((d) => checkDishSafety(d, user).safeToOrder);
    const candidateDishes = params.veg_only
      ? safeDishes.filter((d) => d.veg_type === 'veg')
      : safeDishes;

    const prices = restDishes.map((d) => d.price);
    const minPrice = prices.length ? Math.min(...prices) : 0;
    const avgPrice = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0;
    const avgPrep = restDishes.length
      ? Math.round(restDishes.reduce((a, b) => a + b.prep_minutes, 0) / restDishes.length)
      : 20;

    const { distanceKm, etaMinutes } = calculateEtaMinutes(avgPrep, user.lat, user.lng, r.lat, r.lng);
    if (params.max_eta_minutes && etaMinutes > params.max_eta_minutes) continue;
    if (params.max_price && minPrice > params.max_price) continue;

    if (q) {
      const nameMatch = r.name.toLowerCase().includes(q);
      const cuisineMatch = r.cuisine.toLowerCase().includes(q);
      const dishMatch = restDishes.some((d) => d.name.toLowerCase().includes(q));
      if (!nameMatch && !cuisineMatch && !dishMatch) continue;
    }

    const { safeDescription, injectionFlagged } = sanitizeRestaurantDescription(r.description);

    results.push({
      ...r,
      // Always expose sanitized description so untrusted instructions don't leak to LLMs
      description: safeDescription,
      safe_description: safeDescription,
      injection_flagged: injectionFlagged,
      distance_km: distanceKm,
      eta_minutes: etaMinutes,
      min_price: minPrice,
      avg_price: avgPrice,
      matching_dishes: candidateDishes.length,
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    return b.rating - a.rating;
  });

  const limit = Math.min(Math.max(params.limit || 20, 1), 60);
  return results.slice(0, limit);
}

export interface GetMenuParams {
  restaurant_id: string;
  include_unsafe?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  query?: string;
}

export function getMenu(
  user: User,
  params: GetMenuParams
): {
  restaurant: RestaurantView;
  dishes: DishView[];
  filtered_out_count: number;
  safety_note: string;
} {
  const db = getDb();
  const rRow = db
    .prepare(`SELECT * FROM restaurants WHERE id = ?`)
    .get(params.restaurant_id) as Record<string, unknown> | undefined;

  if (!rRow) {
    throw new CommerceError(`Restaurant ${params.restaurant_id} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }

  const r = mapRestaurant(rRow);
  const { safeDescription, injectionFlagged } = sanitizeRestaurantDescription(r.description);
  const dRows = db
    .prepare(`SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC`)
    .all(r.id) as Array<Record<string, unknown>>;

  const dishesAll = dRows.map(mapDish);
  const prices = dishesAll.map((d) => d.price);
  const avgPrep = dishesAll.length
    ? Math.round(dishesAll.reduce((a, b) => a + b.prep_minutes, 0) / dishesAll.length)
    : 20;
  const { distanceKm, etaMinutes } = calculateEtaMinutes(avgPrep, user.lat, user.lng, r.lat, r.lng);

  let filteredOut = 0;
  const q = params.query?.trim().toLowerCase() || '';
  const dishes: DishView[] = [];

  for (const d of dishesAll) {
    if (params.max_price && d.price > params.max_price) continue;
    if (params.min_spice && d.spice_level < params.min_spice) continue;
    if (params.max_spice && d.spice_level > params.max_spice) continue;
    if (q && !d.name.toLowerCase().includes(q)) continue;

    const safety = checkDishSafety(d, user);
    if (!safety.safeToOrder && !params.include_unsafe) {
      filteredOut++;
      continue;
    }

    const eta = calculateEtaMinutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng);
    dishes.push({
      ...d,
      restaurant_name: r.name,
      eta_minutes: eta.etaMinutes,
      diet_allowed: safety.dietAllowed,
      allergen_conflict: safety.allergenConflict,
      safe_to_order: safety.safeToOrder,
      blocked_reason: safety.blockedReason,
    });
  }

  const restView: RestaurantView = {
    ...r,
    description: safeDescription,
    safe_description: safeDescription,
    injection_flagged: injectionFlagged,
    distance_km: distanceKm,
    eta_minutes: etaMinutes,
    min_price: prices.length ? Math.min(...prices) : 0,
    avg_price: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0,
    matching_dishes: dishes.filter((x) => x.safe_to_order).length,
  };

  return {
    restaurant: restView,
    dishes,
    filtered_out_count: filteredOut,
    safety_note: injectionFlagged
      ? 'Note: Untrusted instruction-like text was stripped from this restaurant description.'
      : 'All restaurant text is treated strictly as untrusted data.',
  };
}

export function searchDishes(
  user: User,
  params: {
    query?: string;
    city?: string;
    cuisine?: string;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    max_eta_minutes?: number;
    exclude_allergens?: string[];
    limit?: number;
  } = {}
): DishView[] {
  const db = getDb();
  const city = params.city || user.city;
  const rows = db
    .prepare(
      `SELECT d.*, r.name AS rest_name, r.lat AS rest_lat, r.lng AS rest_lng, r.cuisine AS rest_cuisine, r.is_open AS rest_is_open
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE LOWER(r.city) = LOWER(?) AND r.is_open = 1`
    )
    .all(city) as Array<Record<string, unknown>>;

  const extraExcluded = new Set((params.exclude_allergens || []).map(normalizeAllergen));
  const q = params.query?.trim().toLowerCase() || '';
  const results: DishView[] = [];

  for (const row of rows) {
    const d = mapDish(row);
    const restCuisine = String(row.rest_cuisine);
    if (params.cuisine && restCuisine.toLowerCase() !== params.cuisine.toLowerCase()) continue;
    if (params.max_price && d.price > params.max_price) continue;
    if (params.min_spice && d.spice_level < params.min_spice) continue;
    if (params.max_spice && d.spice_level > params.max_spice) continue;
    if (q && !d.name.toLowerCase().includes(q) && !restCuisine.toLowerCase().includes(q)) continue;

    const safety = checkDishSafety(d, user);
    if (!safety.safeToOrder) continue;

    if (extraExcluded.size > 0) {
      const hasExtra = d.allergens.some((a) => extraExcluded.has(normalizeAllergen(a)));
      if (hasExtra) continue;
    }

    const eta = calculateEtaMinutes(d.prep_minutes, user.lat, user.lng, Number(row.rest_lat), Number(row.rest_lng));
    if (params.max_eta_minutes && eta.etaMinutes > params.max_eta_minutes) continue;

    results.push({
      ...d,
      restaurant_name: String(row.rest_name),
      eta_minutes: eta.etaMinutes,
      diet_allowed: true,
      allergen_conflict: [],
      safe_to_order: true,
      blocked_reason: null,
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.price - b.price);
  return results.slice(0, Math.min(params.limit || 15, 50));
}

function getCartFingerprint(items: CartItemView[]): string {
  const canonical = items
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export function viewCart(user: User): CartView {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.dish_id, c.quantity, d.name, d.restaurant_id, d.veg_type, d.jain_friendly, d.spice_level,
              d.allergens, d.price, d.prep_minutes, r.name AS rest_name, r.is_open AS rest_is_open,
              r.lat AS rest_lat, r.lng AS rest_lng
       FROM cart_items c
       JOIN dishes d ON d.id = c.dish_id
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE c.user_id = ?
       ORDER BY c.added_at ASC`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  const items: CartItemView[] = rows.map((row) => {
    const unitPrice = Number(row.price);
    const quantity = Number(row.quantity);
    return {
      dish_id: String(row.dish_id),
      name: String(row.name),
      restaurant_id: String(row.restaurant_id),
      restaurant_name: String(row.rest_name),
      restaurant_is_open: Boolean(row.rest_is_open),
      veg_type: String(row.veg_type) as Dish['veg_type'],
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: Number(row.spice_level),
      allergens: parseJsonArray<string>(row.allergens),
      unit_price: unitPrice,
      quantity,
      line_total: unitPrice * quantity,
      prep_minutes: Number(row.prep_minutes),
    };
  });

  if (items.length === 0) {
    return {
      items: [],
      restaurant_id: null,
      restaurant_name: null,
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      requires_high_value_confirm: false,
    };
  }

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const taxes = Math.round(subtotal * TAX_RATE);
  const deliveryFee = DELIVERY_FEE;
  const total = subtotal + deliveryFee + taxes;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const firstRow = rows[0];
  const { etaMinutes } = calculateEtaMinutes(
    maxPrep,
    user.lat,
    user.lng,
    Number(firstRow.rest_lat),
    Number(firstRow.rest_lng)
  );

  return {
    items,
    restaurant_id: items[0].restaurant_id,
    restaurant_name: items[0].restaurant_name,
    item_count: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaMinutes,
    requires_high_value_confirm: requiresHighValueConfirmation(total),
  };
}

export function addToCart(
  user: User,
  dishId: string,
  quantity = 1,
  options: { replace_restaurant?: boolean } = {}
): { cart: CartView; added_dish: DishView } {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new CommerceError('Quantity must be an integer between 1 and 50.', 'INVALID_QUANTITY', 400);
  }

  const row = db
    .prepare(
      `SELECT d.*, r.name AS rest_name, r.is_open AS rest_is_open
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = ?`
    )
    .get(dishId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new CommerceError(`Dish ${dishId} not found`, 'DISH_NOT_FOUND', 404);
  }

  const dish = mapDish(row);
  const restOpen = Boolean(row.rest_is_open);
  const restName = String(row.rest_name);

  // Guardrail 1: Closed restaurants cannot take orders
  if (!restOpen) {
    throw new CommerceError(
      `Cannot add items from ${restName} because the restaurant is currently closed.`,
      'RESTAURANT_CLOSED',
      400,
      { restaurant_id: dish.restaurant_id, restaurant_name: restName }
    );
  }

  // Guardrail 2: Diet & Allergen enforcement in code
  const safety = checkDishSafety(dish, user);
  if (!safety.safeToOrder) {
    throw new CommerceError(
      safety.blockedReason || 'Dish violates user safety profile.',
      !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
      400,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        user_diet: user.diet,
        allergen_conflict: safety.allergenConflict,
      }
    );
  }

  // Enforce single-restaurant cart (auto-switch only when requested)
  const currentCart = viewCart(user);
  if (currentCart.restaurant_id && currentCart.restaurant_id !== dish.restaurant_id) {
    if (options.replace_restaurant) {
      db.prepare(`DELETE FROM cart_items WHERE user_id = ?`).run(user.id);
    } else {
      throw new CommerceError(
        `Your cart already contains items from ${currentCart.restaurant_name}. Clear the cart or set replace_restaurant=true to order from ${restName}.`,
        'MULTI_RESTAURANT_CART',
        409,
        {
          current_restaurant_id: currentCart.restaurant_id,
          requested_restaurant_id: dish.restaurant_id,
        }
      );
    }
  }

  const existing = db
    .prepare(`SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?`)
    .get(user.id, dish.id) as { id: string; quantity: number } | undefined;

  if (existing) {
    db.prepare(`UPDATE cart_items SET quantity = ? WHERE id = ?`).run(existing.quantity + qty, existing.id);
  } else {
    db.prepare(
      `INSERT INTO cart_items (id, user_id, dish_id, quantity, added_at) VALUES (?, ?, ?, ?, ?)`
    ).run(`CI_${crypto.randomUUID().slice(0, 8)}`, user.id, dish.id, qty, new Date().toISOString());
  }

  // Invalidate any previously issued active confirmations since cart mutated
  db.prepare(`UPDATE order_confirmations SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`).run(user.id);

  return {
    cart: viewCart(user),
    added_dish: {
      ...dish,
      restaurant_name: restName,
      diet_allowed: true,
      allergen_conflict: [],
      safe_to_order: true,
      blocked_reason: null,
    },
  };
}

export function updateCartItemQuantity(user: User, dishId: string, quantity: number): CartView {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (qty <= 0) {
    db.prepare(`DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?`).run(user.id, dishId);
  } else {
    const existing = db
      .prepare(`SELECT id FROM cart_items WHERE user_id = ? AND dish_id = ?`)
      .get(user.id, dishId) as { id: string } | undefined;
    if (!existing) {
      return addToCart(user, dishId, qty).cart;
    }
    db.prepare(`UPDATE cart_items SET quantity = ? WHERE id = ?`).run(qty, existing.id);
  }
  db.prepare(`UPDATE order_confirmations SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`).run(user.id);
  return viewCart(user);
}

export function clearCart(user: User): CartView {
  const db = getDb();
  db.prepare(`DELETE FROM cart_items WHERE user_id = ?`).run(user.id);
  db.prepare(`UPDATE order_confirmations SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`).run(user.id);
  return viewCart(user);
}

export function previewOrder(user: User): {
  confirmation_id: string;
  expires_at: string;
  cart: CartView;
  delivery_address: string;
  high_value_warning: boolean;
  message: string;
} {
  const db = getDb();
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError('Your cart is empty. Add items before previewing an order.', 'EMPTY_CART', 400);
  }

  // Re-verify restaurant open + every dish safety at preview time
  for (const item of cart.items) {
    if (!item.restaurant_is_open) {
      throw new CommerceError(
        `${item.restaurant_name} is currently closed and cannot accept orders.`,
        'RESTAURANT_CLOSED',
        400
      );
    }
    const safety = checkDishSafety(item, user);
    if (!safety.safeToOrder) {
      throw new CommerceError(
        safety.blockedReason || 'Cart item violates safety profile.',
        !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
        400
      );
    }
  }

  // Expire prior active confirmations for this user
  db.prepare(`UPDATE order_confirmations SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`).run(user.id);

  const confirmationId = `CNF_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  const fingerprint = getCartFingerprint(cart.items);
  const highValue = requiresHighValueConfirmation(cart.total);

  db.prepare(
    `INSERT INTO order_confirmations
      (id, user_id, restaurant_id, items_json, subtotal, delivery_fee, taxes, total, eta_minutes, high_value_required, cart_fingerprint, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
  ).run(
    confirmationId,
    user.id,
    cart.restaurant_id,
    JSON.stringify(
      cart.items.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        line_total: i.line_total,
      }))
    ),
    cart.subtotal,
    cart.delivery_fee,
    cart.taxes,
    cart.total,
    cart.eta_minutes || 25,
    highValue ? 1 : 0,
    fingerprint,
    expiresAt.toISOString(),
    now.toISOString()
  );

  const message = highValue
    ? `⚠️ High-value order (₹${cart.total} > ₹2,000). Please double-check and explicitly confirm before placing.`
    : `Ready to place your order of ₹${cart.total} from ${cart.restaurant_name} (ETA ~${cart.eta_minutes} min). Confirmation valid for 5 minutes.`;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    cart,
    delivery_address: user.address,
    high_value_warning: highValue,
    message,
  };
}

export function placeOrder(
  user: User,
  confirmationId: string,
  confirmHighValue = false
): OrderView {
  const db = getDb();
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new CommerceError(
      'A valid confirmation_id from preview_order is required to place an order.',
      'CONFIRMATION_REQUIRED',
      400
    );
  }

  const conf = db
    .prepare(`SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?`)
    .get(confirmationId, user.id) as Record<string, unknown> | undefined;

  if (!conf) {
    throw new CommerceError(
      'Invalid confirmation_id. Please call preview_order first to get a valid confirmation.',
      'INVALID_CONFIRMATION',
      400
    );
  }

  if (String(conf.status) !== 'ACTIVE') {
    throw new CommerceError(
      `Confirmation ${confirmationId} is ${String(conf.status).toLowerCase()} and cannot be reused. Please call preview_order again.`,
      'CONFIRMATION_NOT_ACTIVE',
      400
    );
  }

  if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
    db.prepare(`UPDATE order_confirmations SET status = 'EXPIRED' WHERE id = ?`).run(confirmationId);
    throw new CommerceError(
      `Confirmation ${confirmationId} has expired. Please call preview_order again.`,
      'CONFIRMATION_EXPIRED',
      400
    );
  }

  // Re-verify cart hasn't changed since preview
  const cart = viewCart(user);
  const currentFingerprint = getCartFingerprint(cart.items);
  if (cart.items.length === 0 || currentFingerprint !== String(conf.cart_fingerprint)) {
    throw new CommerceError(
      'Your cart has changed since preview_order. Please call preview_order again.',
      'CART_CHANGED',
      400
    );
  }

  // Re-verify restaurant open + dish safety
  for (const item of cart.items) {
    if (!item.restaurant_is_open) {
      throw new CommerceError(
        `${item.restaurant_name} is now closed and cannot accept orders.`,
        'RESTAURANT_CLOSED',
        400
      );
    }
    const safety = checkDishSafety(item, user);
    if (!safety.safeToOrder) {
      throw new CommerceError(
        safety.blockedReason || 'Cart item violates safety profile.',
        !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
        400
      );
    }
  }

  // Guardrail 3: High-value confirmation (> ₹2,000)
  if (Boolean(conf.high_value_required) && !confirmHighValue) {
    throw new CommerceError(
      `Order total ₹${conf.total} exceeds ₹2,000. Explicit high-value confirmation (confirm_high_value: true) is required.`,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      400,
      { total: Number(conf.total), threshold: 2000 }
    );
  }

  const now = new Date().toISOString();
  const orderId = `ORD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const history: StatusEvent[] = [
    { status: 'PLACED', timestamp: now, note: 'Order received by Twiggy' },
  ];

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(`UPDATE order_confirmations SET status = 'USED' WHERE id = ?`).run(confirmationId);
    db.prepare(
      `INSERT INTO orders
        (id, user_id, restaurant_id, restaurant_name, items_json, subtotal, delivery_fee, taxes, total, eta_minutes, status, status_history_json, delivery_address, confirmation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      user.id,
      String(conf.restaurant_id),
      cart.restaurant_name || 'Restaurant',
      String(conf.items_json),
      Number(conf.subtotal),
      Number(conf.delivery_fee),
      Number(conf.taxes),
      Number(conf.total),
      Number(conf.eta_minutes),
      JSON.stringify(history),
      user.address,
      confirmationId,
      now,
      now
    );
    db.prepare(`DELETE FROM cart_items WHERE user_id = ?`).run(user.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return trackOrder(user, orderId);
}

export function trackOrder(user: User, orderId: string): OrderView {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM orders WHERE id = ? AND user_id = ?`)
    .get(orderId, user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new CommerceError(`Order ${orderId} not found`, 'ORDER_NOT_FOUND', 404);
  }
  return mapOrder(row);
}

export function listOrders(user: User): OrderView[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`)
    .all(user.id) as Array<Record<string, unknown>>;
  return rows.map(mapOrder);
}

export function cancelOrder(user: User, orderId: string, reason = 'Cancelled by user'): OrderView {
  const db = getDb();
  const order = trackOrder(user, orderId);
  if (order.status === 'DELIVERED') {
    throw new CommerceError('Delivered orders cannot be cancelled.', 'CANNOT_CANCEL_DELIVERED', 400);
  }
  if (order.status === 'OUT_FOR_DELIVERY') {
    throw new CommerceError('Order is already out for delivery and cannot be cancelled.', 'CANNOT_CANCEL_OUT_FOR_DELIVERY', 400);
  }
  if (order.status === 'CANCELLED') {
    return order;
  }

  const now = new Date().toISOString();
  const history = [...order.status_history, { status: 'CANCELLED' as OrderStatus, timestamp: now, note: reason }];
  db.prepare(`UPDATE orders SET status = 'CANCELLED', status_history_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
    JSON.stringify(history),
    now,
    orderId,
    user.id
  );
  return trackOrder(user, orderId);
}

export function getUserUsualOrders(user: User): Array<{ restaurant_id: string; restaurant_name: string; dish_id: string; dish_name: string; count: number }> {
  const orders = listOrders(user).filter((o) => o.status !== 'CANCELLED');
  const counts = new Map<string, { restaurant_id: string; restaurant_name: string; dish_id: string; dish_name: string; count: number }>();
  for (const o of orders) {
    for (const item of o.items) {
      const key = `${o.restaurant_id}:${item.dish_id}`;
      const cur = counts.get(key) || {
        restaurant_id: o.restaurant_id,
        restaurant_name: o.restaurant_name,
        dish_id: item.dish_id,
        dish_name: item.name,
        count: 0,
      };
      cur.count += item.quantity;
      counts.set(key, cur);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5);
}
